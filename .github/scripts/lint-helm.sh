#!/usr/bin/env bash
# Lint, render, and schema-validate the Helm chart. Requires network access:
# kubeconform downloads Kubernetes and CRD JSON schemas.
set -euo pipefail

CHART_DIR="charts/ocg"
VALUES_FILE=".github/scripts/helm-ci-values.yaml"
RELEASE_NAME="ocg"
NAMESPACE="default"
TEST_CA_CERT=$'-----BEGIN CERTIFICATE-----\nCI-TEST-CERT\n-----END CERTIFICATE-----'
# Default migrator Job deadline expected in every rendered case.
EXPECTED_ACTIVE_DEADLINE_SECONDS=7200
# Validate against the chart's minimum supported Kubernetes version and a current release.
KUBECONFORM_KUBERNETES_VERSIONS=(1.23.0 1.35.0)
# CRD schemas (ServiceMonitor) come from the Datree CRDs catalog, pinned to a commit.
KUBECONFORM_CRD_SCHEMA_LOCATION='https://raw.githubusercontent.com/datreeio/CRDs-catalog/a156431e79b70bc42c4a280a90abc1d5f1045e69/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'

for cmd in helm kubeconform yq; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "error: required tool '$cmd' not found in PATH" >&2
    exit 1
  fi
done

tmp_dir=$(mktemp -d)
trap 'rm -rf "$tmp_dir"' EXIT
kubeconform_cache="$tmp_dir/kubeconform-cache"
mkdir -p "$kubeconform_cache"

full_feature_args=(
  --set postgresql.enabled=false
  --set db.host=db.example.com
  --set db.sslMode=require
  --set db.tls.mode=verify-full
  --set-string "db.tls.caCert=${TEST_CA_CERT}"
  --set dynamicResourceNamePrefixEnabled=true
  --set redirector.enabled=true
  --set redirector.ingress.enabled=true
  --set images.provider=s3
  --set images.s3.bucket=ci-test-bucket
  --set images.s3.region=us-east-1
  --set images.s3.connectTimeoutSecs=15
  --set images.s3.requestTimeoutSecs=45
  --set meetings.zoom.enabled=true
  --set payments.enabled=true
  --set externalPayments.enabled=true
  --set 'externalPayments.allowedCountries={US}'
  --set server.rateLimit.enabled=true
  --set server.rateLimit.clientIp.source=header
  --set 'server.redirectHosts={alt.example.com}'
  --set server.security.cspReportOnly=true
  --set server.security.cspReportUri=https://reports.example.com/csp
)

ha_feature_args=(
  --set dynamicResourceNamePrefixEnabled=true
  --set redirector.enabled=true
  --set redirector.deploy.resources.requests.cpu=50m
  --set server.deploy.resources.requests.cpu=100m
  --set server.deploy.resources.requests.memory=128Mi
  --set server.deploy.autoscaling.enabled=true
  --set server.deploy.autoscaling.targetMemoryUtilizationPercentage=75
  --set server.deploy.podDisruptionBudget.minAvailable=1
  --set server.metrics.enabled=true
  --set server.metrics.serviceMonitor.enabled=true
  --set server.metrics.serviceMonitor.labels.release=prometheus
  --set server.networkPolicy.enabled=true
  --set 'server.networkPolicy.egress[0].to[0].namespaceSelector.matchLabels.kubernetes\.io/metadata\.name=default'
  --set redirector.deploy.autoscaling.enabled=true
  --set redirector.networkPolicy.enabled=true
)

assert_eq() {
  local label="$1"
  local actual="$2"
  local expected="$3"
  if [ "$actual" != "$expected" ]; then
    echo "assertion failed ($label): expected '$expected', got '$actual'" >&2
    exit 1
  fi
}

# Render a matrix case and validate it. The profile selects the expected optional features:
# default (server only), full (redirector and integrations), or ha (redirector, HPA, metrics,
# ServiceMonitor, and NetworkPolicy).
render_and_validate() {
  local case_name="$1"
  local mode="$2"
  local db_mode="$3"
  local prefix="$4"
  local profile="$5"
  shift 5

  local expect_full_features=false expect_ha=false expect_redirector=true
  case "$profile" in
    default) expect_redirector=false ;;
    full) expect_full_features=true ;;
    ha) expect_ha=true ;;
    *) echo "error: unknown profile '$profile'" >&2; exit 1 ;;
  esac

  local out="$tmp_dir/${case_name}.yaml"
  local extra_flags=()
  if [ "$mode" = "upgrade" ]; then
    extra_flags+=(--is-upgrade)
  fi

  echo "- Rendering $case_name.."
  helm template "$RELEASE_NAME" "$CHART_DIR" \
    --namespace "$NAMESPACE" \
    -f "$VALUES_FILE" \
    ${extra_flags[@]+"${extra_flags[@]}"} \
    "$@" >"$out"

  # Ensure every rendered Kubernetes manifest is valid YAML and matches its schema.
  yq eval '.' "$out" >/dev/null
  validate_schemas "$out"

  # Verify embedded server.yml parses as valid YAML and targets the expected DB host.
  local server_yml="$tmp_dir/${case_name}-server.yml"
  yq -r "select(.kind == \"Secret\" and .metadata.name == \"${prefix}server-config\") | .stringData[\"server.yml\"]" "$out" >"$server_yml"
  yq eval '.' "$server_yml" >/dev/null
  local expected_db_host
  if [ "$db_mode" = "bundled" ]; then
    expected_db_host="${RELEASE_NAME}-postgresql.${NAMESPACE}"
  else
    expected_db_host="db.example.com"
  fi
  assert_eq "$case_name server.yml db.host" "$(yq -r '.db.host' "$server_yml")" "$expected_db_host"

  # Verify security header defaults vs explicit full-feature overrides.
  if [ "$expect_full_features" = "true" ]; then
    assert_eq "$case_name server.yml server.security.csp_report_only" "$(yq -r '.server.security.csp_report_only' "$server_yml")" "true"
    assert_eq "$case_name server.yml server.security.csp_report_uri" "$(yq -r '.server.security.csp_report_uri' "$server_yml")" "https://reports.example.com/csp"
  else
    assert_eq "$case_name server.yml server.security.csp_report_only" "$(yq -r '.server.security.csp_report_only' "$server_yml")" "false"
    assert_eq "$case_name server.yml server.security.csp_report_uri" "$(yq -r '.server.security.csp_report_uri' "$server_yml")" "null"
  fi

  # Guard dbmigrator-config hook contract across both install and upgrade.
  local migrator_hook migrator_delete_policy
  migrator_hook=$(yq -r "select(.kind == \"Secret\" and .metadata.name == \"${prefix}dbmigrator-config\") | .metadata.annotations[\"helm.sh/hook\"]" "$out")
  migrator_delete_policy=$(yq -r "select(.kind == \"Secret\" and .metadata.name == \"${prefix}dbmigrator-config\") | .metadata.annotations[\"helm.sh/hook-delete-policy\"]" "$out")
  assert_eq "$case_name dbmigrator-config hook" "$migrator_hook" "pre-install,pre-upgrade"
  assert_eq "$case_name dbmigrator-config hook-delete-policy" "$migrator_delete_policy" "before-hook-creation"

  # Verify install vs upgrade Job and initContainer transitions.
  local job_names wait_init
  job_names=$(yq -r 'select(.kind == "Job") | .metadata.name' "$out" | tr '\n' ' ' | sed 's/ *$//')
  wait_init=$(yq -r "select(.kind == \"Deployment\" and .metadata.name == \"${prefix}server\") | .spec.template.spec.initContainers[] | select(.name == \"check-dbmigrator-run\") | .name" "$out")
  if [ "$mode" = "install" ]; then
    assert_eq "$case_name Job name" "$job_names" "${prefix}dbmigrator-install"
    local install_job_hook
    install_job_hook=$(yq -r "select(.kind == \"Job\" and .metadata.name == \"${prefix}dbmigrator-install\") | .metadata.annotations[\"helm.sh/hook\"] // \"\"" "$out")
    assert_eq "$case_name dbmigrator-install hook" "$install_job_hook" ""
    assert_eq "$case_name server check-dbmigrator-run" "$wait_init" "check-dbmigrator-run"
  else
    assert_eq "$case_name Job name" "$job_names" "${prefix}dbmigrator-upgrade"
    local upgrade_job_hook
    upgrade_job_hook=$(yq -r "select(.kind == \"Job\" and .metadata.name == \"${prefix}dbmigrator-upgrade\") | .metadata.annotations[\"helm.sh/hook\"]" "$out")
    assert_eq "$case_name dbmigrator-upgrade hook" "$upgrade_job_hook" "pre-upgrade"
    assert_eq "$case_name server check-dbmigrator-run" "$wait_init" ""
  fi

  # Verify bundled vs external PostgreSQL StatefulSet presence.
  local pg_statefulsets
  pg_statefulsets=$(yq -r 'select(.kind == "StatefulSet") | .metadata.name' "$out")
  if [ "$db_mode" = "bundled" ]; then
    assert_eq "$case_name postgresql StatefulSet" "$pg_statefulsets" "${RELEASE_NAME}-postgresql"
  else
    assert_eq "$case_name postgresql StatefulSet" "$pg_statefulsets" ""
  fi

  # Verify optional redirector manifests and multiline DB TLS CA rendering when enabled.
  if [ "$expect_full_features" = "true" ]; then
    local redirector_yml="$tmp_dir/${case_name}-redirector.yml"
    yq -r "select(.kind == \"Secret\" and .metadata.name == \"${prefix}redirector-config\") | .stringData[\"redirector.yml\"]" "$out" >"$redirector_yml"
    yq eval '.' "$redirector_yml" >/dev/null
    assert_eq "$case_name redirector.yml db.host" "$(yq -r '.db.host' "$redirector_yml")" "$expected_db_host"
    assert_eq "$case_name server.yml db.tls.ca_cert" "$(yq -r '.db.tls.ca_cert' "$server_yml")" "$TEST_CA_CERT"
    assert_eq "$case_name server.yml images.connect_timeout_secs" "$(yq -r '.images.connect_timeout_secs' "$server_yml")" "15"
    assert_eq "$case_name server.yml images.request_timeout_secs" "$(yq -r '.images.request_timeout_secs' "$server_yml")" "45"
    assert_eq "$case_name redirector.yml db.tls.ca_cert" "$(yq -r '.db.tls.ca_cert' "$redirector_yml")" "$TEST_CA_CERT"
    assert_eq "$case_name dbmigrator-config ca.crt" "$(yq -r "select(.kind == \"Secret\" and .metadata.name == \"${prefix}dbmigrator-config\") | .stringData[\"ca.crt\"]" "$out")" "$TEST_CA_CERT"
  fi

  validate_hardening "$case_name" "$mode" "$prefix" "$out" "$expect_redirector"
  validate_ha_features "$case_name" "$prefix" "$out" "$server_yml" "$expect_ha"
}

# Validate rendered manifests against Kubernetes and CRD JSON schemas.
validate_schemas() {
  local file="$1"
  local version
  for version in "${KUBECONFORM_KUBERNETES_VERSIONS[@]}"; do
    kubeconform -strict -summary \
      -cache "$kubeconform_cache" \
      -kubernetes-version "$version" \
      -schema-location default \
      -schema-location "$KUBECONFORM_CRD_SCHEMA_LOCATION" \
      "$file"
  done
}

# Count rendered resources of a kind (optionally with a given name).
count_resources() {
  local file="$1"
  local kind="$2"
  local name="${3:-}"
  if [ -n "$name" ]; then
    yq ea -r "[select(.kind == \"$kind\" and .metadata.name == \"$name\")] | length" "$file"
  else
    yq ea -r "[select(.kind == \"$kind\")] | length" "$file"
  fi
}

# Verify hardening defaults shared by every rendered case.
validate_hardening() {
  local case_name="$1"
  local mode="$2"
  local prefix="$3"
  local out="$4"
  local expect_redirector="$5"
  local component deployment containers expected_containers

  # Install renders the check-db-ready, check-dbmigrator-run, and app containers.
  if [ "$mode" = "install" ]; then
    expected_containers=3
  else
    expected_containers=2
  fi

  for component in server redirector; do
    deployment="select(.kind == \"Deployment\" and .metadata.name == \"${prefix}${component}\")"
    if [ "$component" = "redirector" ] && [ "$expect_redirector" != "true" ]; then
      assert_eq "$case_name redirector Deployment" "$(count_resources "$out" Deployment "${prefix}redirector")" "0"
      assert_eq "$case_name redirector PodDisruptionBudget" "$(count_resources "$out" PodDisruptionBudget "${prefix}redirector")" "0"
      continue
    fi
    assert_eq "$case_name $component Deployment" "$(count_resources "$out" Deployment "${prefix}${component}")" "1"
    assert_eq "$case_name $component PodDisruptionBudget" "$(count_resources "$out" PodDisruptionBudget "${prefix}${component}")" "1"
    assert_eq "$case_name $component runAsNonRoot" "$(yq -r "$deployment | .spec.template.spec.securityContext.runAsNonRoot" "$out")" "true"
    assert_eq "$case_name $component runAsUser" "$(yq -r "$deployment | .spec.template.spec.securityContext.runAsUser" "$out")" "10001"
    assert_eq "$case_name $component runAsGroup" "$(yq -r "$deployment | .spec.template.spec.securityContext.runAsGroup" "$out")" "10001"
    assert_eq "$case_name $component seccompProfile" "$(yq -r "$deployment | .spec.template.spec.securityContext.seccompProfile.type" "$out")" "RuntimeDefault"
    assert_eq "$case_name $component checksum/config" "$(yq -r "$deployment | .spec.template.metadata.annotations[\"checksum/config\"] | test(\"^[0-9a-f]{64}$\")" "$out")" "true"
    assert_eq "$case_name $component strategy maxUnavailable" "$(yq -r "$deployment | .spec.strategy.rollingUpdate.maxUnavailable" "$out")" "0"
    assert_eq "$case_name $component topology spread" "$(yq -o json -I 0 "$deployment | .spec.template.spec.topologySpreadConstraints[0].labelSelector.matchLabels" "$out")" "{\"app.kubernetes.io/component\":\"${component}\",\"app.kubernetes.io/instance\":\"${RELEASE_NAME}\",\"app.kubernetes.io/name\":\"ocg\"}"
    assert_eq "$case_name $component startupProbe" "$(yq -r "$deployment | .spec.template.spec.containers[0].startupProbe | length > 0" "$out")" "true"
    assert_eq "$case_name $component livenessProbe" "$(yq -r "$deployment | .spec.template.spec.containers[0].livenessProbe | length > 0" "$out")" "true"

    # Every container (including init containers) must be locked down.
    containers="[$deployment | (.spec.template.spec.initContainers[], .spec.template.spec.containers[])]"
    assert_eq "$case_name $component container count" "$(yq ea -r "$containers | length" "$out")" "$expected_containers"
    assert_eq "$case_name $component readOnlyRootFilesystem" "$(yq ea -r "$containers | map(.securityContext.readOnlyRootFilesystem == true) | all" "$out")" "true"
    assert_eq "$case_name $component allowPrivilegeEscalation" "$(yq ea -r "$containers | map(.securityContext.allowPrivilegeEscalation == false) | all" "$out")" "true"
    assert_eq "$case_name $component capabilities drop" "$(yq ea -r "$containers | map(.securityContext.capabilities.drop[0] == \"ALL\") | all" "$out")" "true"

    # kubectl keeps its cache in the tmp emptyDir on install; upgrades drop both.
    local tmp_volume
    tmp_volume=$(yq -r "$deployment | .spec.template.spec.volumes[] | select(.name == \"tmp\") | .emptyDir | tag" "$out")
    if [ "$mode" = "install" ]; then
      assert_eq "$case_name $component kubectl cache dir" "$(yq -r "$deployment | .spec.template.spec.initContainers[] | select(.name == \"check-dbmigrator-run\") | .command | contains([\"--cache-dir=/tmp/.kube\"])" "$out")" "true"
      assert_eq "$case_name $component kubectl tmp mount" "$(yq -r "$deployment | .spec.template.spec.initContainers[] | select(.name == \"check-dbmigrator-run\") | .volumeMounts[] | select(.name == \"tmp\") | .mountPath" "$out")" "/tmp"
      assert_eq "$case_name $component tmp volume" "$tmp_volume" "!!map"
    else
      assert_eq "$case_name $component tmp volume" "$tmp_volume" ""
    fi
  done

  # Server liveness and startup probes target the DB-free /livez endpoint; the redirector
  # (no /livez) uses TCP probes.
  local server="select(.kind == \"Deployment\" and .metadata.name == \"${prefix}server\")"
  assert_eq "$case_name server livenessProbe path" "$(yq -r "$server | .spec.template.spec.containers[0].livenessProbe.httpGet.path" "$out")" "/livez"
  assert_eq "$case_name server startupProbe path" "$(yq -r "$server | .spec.template.spec.containers[0].startupProbe.httpGet.path" "$out")" "/livez"
  if [ "$expect_redirector" = "true" ]; then
    local redirector="select(.kind == \"Deployment\" and .metadata.name == \"${prefix}redirector\")"
    assert_eq "$case_name redirector livenessProbe" "$(yq -r "$redirector | .spec.template.spec.containers[0].livenessProbe.tcpSocket.port" "$out")" "http"
    assert_eq "$case_name redirector startupProbe" "$(yq -r "$redirector | .spec.template.spec.containers[0].startupProbe.tcpSocket.port" "$out")" "http"
  fi

  # Migrator Job bounds and hardening; the TTL applies only to the pre-upgrade hook Job.
  local job_name="${prefix}dbmigrator-${mode}"
  local job="select(.kind == \"Job\" and .metadata.name == \"${job_name}\")"
  local job_containers="[$job | (.spec.template.spec.initContainers[], .spec.template.spec.containers[])]"
  assert_eq "$case_name dbmigrator container count" "$(yq ea -r "$job_containers | length" "$out")" "2"
  assert_eq "$case_name dbmigrator backoffLimit" "$(yq -r "$job | .spec.backoffLimit" "$out")" "3"
  assert_eq "$case_name dbmigrator activeDeadlineSeconds" "$(yq -r "$job | .spec.activeDeadlineSeconds" "$out")" "$EXPECTED_ACTIVE_DEADLINE_SECONDS"
  assert_eq "$case_name dbmigrator runAsNonRoot" "$(yq -r "$job | .spec.template.spec.securityContext.runAsNonRoot" "$out")" "true"
  assert_eq "$case_name dbmigrator runAsUser" "$(yq -r "$job | .spec.template.spec.securityContext.runAsUser" "$out")" "10001"
  assert_eq "$case_name dbmigrator readOnlyRootFilesystem" "$(yq ea -r "$job_containers | map(.securityContext.readOnlyRootFilesystem == true) | all" "$out")" "true"
  assert_eq "$case_name dbmigrator allowPrivilegeEscalation" "$(yq ea -r "$job_containers | map(.securityContext.allowPrivilegeEscalation == false) | all" "$out")" "true"
  assert_eq "$case_name dbmigrator capabilities drop" "$(yq ea -r "$job_containers | map(.securityContext.capabilities.drop[0] == \"ALL\") | all" "$out")" "true"
  if [ "$mode" = "install" ]; then
    assert_eq "$case_name dbmigrator ttlSecondsAfterFinished" "$(yq -r "$job | .spec.ttlSecondsAfterFinished" "$out")" "null"
  else
    assert_eq "$case_name dbmigrator ttlSecondsAfterFinished" "$(yq -r "$job | .spec.ttlSecondsAfterFinished" "$out")" "86400"
  fi

  # The public server Service never exposes the metrics port.
  local server_service="select(.kind == \"Service\" and .metadata.name == \"${prefix}server\")"
  assert_eq "$case_name server Service" "$(count_resources "$out" Service "${prefix}server")" "1"
  assert_eq "$case_name server Service metrics port" "$(yq ea -r "[$server_service | .spec.ports[] | select(.targetPort == \"metrics\" or .targetPort == 9090 or .port == 9090)] | length" "$out")" "0"
}

# Verify opt-in HA, metrics, and network policy resources (enabled or disabled).
validate_ha_features() {
  local case_name="$1"
  local prefix="$2"
  local out="$3"
  local server_yml="$4"
  local expect_ha="$5"
  local server="select(.kind == \"Deployment\" and .metadata.name == \"${prefix}server\")"
  local redirector="select(.kind == \"Deployment\" and .metadata.name == \"${prefix}redirector\")"

  if [ "$expect_ha" = "true" ]; then
    assert_eq "$case_name HorizontalPodAutoscaler count" "$(count_resources "$out" HorizontalPodAutoscaler)" "2"
    assert_eq "$case_name server replicas omitted" "$(yq -r "$server | .spec.replicas" "$out")" "null"
    assert_eq "$case_name redirector replicas omitted" "$(yq -r "$redirector | .spec.replicas" "$out")" "null"
    assert_eq "$case_name server HPA scaleTargetRef" "$(yq -r "select(.kind == \"HorizontalPodAutoscaler\" and .metadata.name == \"${prefix}server\") | .spec.scaleTargetRef.name" "$out")" "${prefix}server"
    assert_eq "$case_name redirector HPA scaleTargetRef" "$(yq -r "select(.kind == \"HorizontalPodAutoscaler\" and .metadata.name == \"${prefix}redirector\") | .spec.scaleTargetRef.name" "$out")" "${prefix}redirector"
    assert_eq "$case_name server HPA metrics" "$(yq -r "select(.kind == \"HorizontalPodAutoscaler\" and .metadata.name == \"${prefix}server\") | .spec.metrics | map(.resource.name) | join(\",\")" "$out")" "cpu,memory"
    assert_eq "$case_name server PDB minAvailable" "$(yq -r "select(.kind == \"PodDisruptionBudget\" and .metadata.name == \"${prefix}server\") | .spec.minAvailable" "$out")" "1"
    assert_eq "$case_name server PDB maxUnavailable" "$(yq -r "select(.kind == \"PodDisruptionBudget\" and .metadata.name == \"${prefix}server\") | .spec.maxUnavailable" "$out")" "null"
    assert_eq "$case_name server.yml metrics.addr" "$(yq -r '.metrics.addr' "$server_yml")" "0.0.0.0:9090"
    assert_eq "$case_name server metrics containerPort" "$(yq -r "$server | .spec.template.spec.containers[0].ports[] | select(.name == \"metrics\") | .containerPort" "$out")" "9090"
    local metrics_service="select(.kind == \"Service\" and .metadata.name == \"${prefix}server-metrics\")"
    assert_eq "$case_name metrics Service type" "$(yq -r "$metrics_service | .spec.type" "$out")" "ClusterIP"
    assert_eq "$case_name metrics Service port" "$(yq -r "$metrics_service | .spec.ports[0].port" "$out")" "9090"
    local service_monitor="select(.kind == \"ServiceMonitor\" and .metadata.name == \"${prefix}server\")"
    assert_eq "$case_name ServiceMonitor release label" "$(yq -r "$service_monitor | .metadata.labels.release" "$out")" "prometheus"
    assert_eq "$case_name ServiceMonitor selector" "$(yq -r "$service_monitor | .spec.selector.matchLabels[\"app.kubernetes.io/component\"]" "$out")" "server-metrics"
    assert_eq "$case_name metrics Service component label" "$(yq -r "$metrics_service | .metadata.labels[\"app.kubernetes.io/component\"]" "$out")" "server-metrics"
    local server_np="select(.kind == \"NetworkPolicy\" and .metadata.name == \"${prefix}server\")"
    assert_eq "$case_name server NetworkPolicy policyTypes" "$(yq -r "$server_np | .spec.policyTypes | join(\",\")" "$out")" "Ingress,Egress"
    assert_eq "$case_name server NetworkPolicy ports" "$(yq -r "$server_np | .spec.ingress | map(.ports[0].port) | join(\",\")" "$out")" "http,metrics"
    assert_eq "$case_name server NetworkPolicy http from" "$(yq -r "$server_np | .spec.ingress[0].from" "$out")" "null"
    assert_eq "$case_name server NetworkPolicy metrics from" "$(yq -o json -I 0 "$server_np | .spec.ingress[1].from" "$out")" '[{"namespaceSelector":{}}]'
    assert_eq "$case_name redirector NetworkPolicy policyTypes" "$(yq -r "select(.kind == \"NetworkPolicy\" and .metadata.name == \"${prefix}redirector\") | .spec.policyTypes | join(\",\")" "$out")" "Ingress"
  else
    assert_eq "$case_name HorizontalPodAutoscaler count" "$(count_resources "$out" HorizontalPodAutoscaler)" "0"
    assert_eq "$case_name server replicas" "$(yq -r "$server | .spec.replicas" "$out")" "1"
    assert_eq "$case_name ServiceMonitor count" "$(count_resources "$out" ServiceMonitor)" "0"
    assert_eq "$case_name server NetworkPolicy count" "$(count_resources "$out" NetworkPolicy "${prefix}server")" "0"
    assert_eq "$case_name redirector NetworkPolicy count" "$(count_resources "$out" NetworkPolicy "${prefix}redirector")" "0"
    assert_eq "$case_name metrics Service count" "$(count_resources "$out" Service "${prefix}server-metrics")" "0"
    assert_eq "$case_name server.yml metrics" "$(yq -r '.metrics' "$server_yml")" "null"
    assert_eq "$case_name server metrics containerPort" "$(yq ea -r "[$server | .spec.template.spec.containers[0].ports[] | select(.name == \"metrics\")] | length" "$out")" "0"
  fi
}

# Render the chart with extra values and print the result (fails on render errors).
render() {
  helm template "$RELEASE_NAME" "$CHART_DIR" --namespace "$NAMESPACE" -f "$VALUES_FILE" "$@"
}

# Print a Deployment's checksum/config annotation for the given extra values.
checksum_for() {
  local deployment="$1"
  shift
  local rendered
  rendered=$(render --set redirector.enabled=true "$@")
  yq -r "select(.kind == \"Deployment\" and .metadata.name == \"${deployment}\") | .spec.template.metadata.annotations[\"checksum/config\"]" - <<<"$rendered"
}

# Verify a Deployment's checksum/config is stable across renders and changes with its config.
assert_checksum_rollout() {
  local deployment="$1"
  shift
  local first second changed
  first=$(checksum_for "$deployment")
  second=$(checksum_for "$deployment")
  changed=$(checksum_for "$deployment" "$@")
  if ! [[ "$first" =~ ^[0-9a-f]{64}$ && "$changed" =~ ^[0-9a-f]{64}$ ]]; then
    echo "assertion failed ($deployment checksum/config): expected sha256 checksums, got '$first' and '$changed'" >&2
    exit 1
  fi
  assert_eq "$deployment checksum/config stable" "$second" "$first"
  if [ "$changed" = "$first" ]; then
    echo "assertion failed ($deployment checksum/config): expected a config change to change the checksum" >&2
    exit 1
  fi
}

assert_template_fails() {
  local label="$1"
  local expected_substring="$2"
  shift 2

  echo "- Verifying negative check ($label).."
  local err_file="$tmp_dir/err.log"
  if helm template "$RELEASE_NAME" "$CHART_DIR" "$@" >/dev/null 2>"$err_file"; then
    echo "assertion failed ($label): expected helm template to fail, but it succeeded" >&2
    exit 1
  fi
  if ! grep -Fq "$expected_substring" "$err_file"; then
    echo "assertion failed ($label): expected error containing '$expected_substring', got:" >&2
    cat "$err_file" >&2
    exit 1
  fi
}

echo "==> Running helm lint checks"
helm lint --strict "$CHART_DIR" -f "$VALUES_FILE"
helm lint --strict "$CHART_DIR" -f "$VALUES_FILE" --set postgresql.enabled=false --set db.host=db.example.com
helm lint --strict "$CHART_DIR" -f "$VALUES_FILE" "${full_feature_args[@]}"
helm lint --strict "$CHART_DIR" -f "$VALUES_FILE" "${ha_feature_args[@]}"

echo "==> Running helm template matrix checks"
render_and_validate install-bundled-db install bundled "" default
render_and_validate upgrade-bundled-db upgrade bundled "" default
render_and_validate install-external-db install external "" default --set postgresql.enabled=false --set db.host=db.example.com
render_and_validate upgrade-external-db upgrade external "" default --set postgresql.enabled=false --set db.host=db.example.com
render_and_validate install-full-features install external "${RELEASE_NAME}-" full "${full_feature_args[@]}"
render_and_validate upgrade-full-features upgrade external "${RELEASE_NAME}-" full "${full_feature_args[@]}"
render_and_validate install-ha-features install bundled "${RELEASE_NAME}-" ha "${ha_feature_args[@]}"
render_and_validate upgrade-ha-features upgrade bundled "${RELEASE_NAME}-" ha "${ha_feature_args[@]}"

echo "==> Running checksum/config rollout checks"
assert_checksum_rollout server --set log.format=pretty
assert_checksum_rollout redirector --set redirector.baseRedirectUrl=https://other.example.com

echo "==> Running value override checks"
rendered=$(render --set server.deploy.strategy.type=Recreate)
assert_eq "server Recreate strategy" "$(yq -o json -I 0 'select(.kind == "Deployment" and .metadata.name == "server") | .spec.strategy' - <<<"$rendered")" '{"type":"Recreate"}'

# Null migrator bounds are omitted; large values render as integers (values files parse numbers as floats).
printf '%s\n' 'dbmigrator:' '  job:' '    activeDeadlineSeconds: 1000000' '    ttlSecondsAfterFinished: 2592000' >"$tmp_dir/large-job-values.yaml"
rendered=$(render --is-upgrade -f "$tmp_dir/large-job-values.yaml")
assert_eq "dbmigrator large activeDeadlineSeconds" "$(yq -r 'select(.kind == "Job") | .spec.activeDeadlineSeconds' - <<<"$rendered")" "1000000"
assert_eq "dbmigrator large ttlSecondsAfterFinished" "$(yq -r 'select(.kind == "Job") | .spec.ttlSecondsAfterFinished' - <<<"$rendered")" "2592000"
rendered=$(render --is-upgrade --set dbmigrator.job.activeDeadlineSeconds=null --set dbmigrator.job.ttlSecondsAfterFinished=null)
assert_eq "dbmigrator null bounds" "$(yq ea -o json -I 0 '[select(.kind == "Job") | .spec | (has("activeDeadlineSeconds"), has("ttlSecondsAfterFinished"))]' - <<<"$rendered")" "[false,false]"

# NetworkPolicy omits the metrics rule when metrics are disabled; peers are tpl-rendered.
printf '%s\n' 'server:' '  networkPolicy:' '    enabled: true' '    ingressFrom:' '      - namespaceSelector:' '          matchLabels:' '            release: "{{ .Release.Name }}"' >"$tmp_dir/network-policy-values.yaml"
rendered=$(render -f "$tmp_dir/network-policy-values.yaml")
assert_eq "server NetworkPolicy without metrics" "$(yq -o json -I 0 'select(.kind == "NetworkPolicy" and .metadata.name == "server") | .spec.ingress' - <<<"$rendered")" '[{"ports":[{"port":"http","protocol":"TCP"}],"from":[{"namespaceSelector":{"matchLabels":{"release":"ocg"}}}]}]'
assert_eq "server NetworkPolicy policyTypes" "$(yq -r 'select(.kind == "NetworkPolicy" and .metadata.name == "server") | .spec.policyTypes | join(",")' - <<<"$rendered")" "Ingress"

# Custom listen ports flow into containerPort, and the metrics Service follows the listener port.
rendered=$(render --set server.addr=0.0.0.0:8000 --set server.metrics.enabled=true --set server.metrics.addr=0.0.0.0:9191)
assert_eq "server custom containerPort" "$(yq -r 'select(.kind == "Deployment" and .metadata.name == "server") | .spec.template.spec.containers[0].ports | map(.containerPort) | join(",")' - <<<"$rendered")" "8000,9191"
assert_eq "metrics Service follows listener port" "$(yq -r 'select(.kind == "Service" and .metadata.name == "server-metrics") | .spec.ports[0].port' - <<<"$rendered")" "9191"

echo "==> Running helm template negative validation checks"
assert_template_fails missing-signing-key "server.badges.signingKey is required"
assert_template_fails invalid-db-tls-ssl-mode "db.sslMode must be require" \
  -f "$VALUES_FILE" \
  --set db.tls.mode=verify-full \
  --set db.tls.caCert=dummy-ca
assert_template_fails service-monitor-without-metrics "server.metrics.serviceMonitor.enabled requires server.metrics.enabled" \
  -f "$VALUES_FILE" \
  --set server.metrics.serviceMonitor.enabled=true
assert_template_fails metrics-port-conflict "server.metrics.addr port must differ from the server.addr port" \
  -f "$VALUES_FILE" \
  --set server.metrics.enabled=true \
  --set server.metrics.addr=0.0.0.0:9000
assert_template_fails addr-without-port "server.addr must be an address with a port" \
  -f "$VALUES_FILE" \
  --set server.addr=localhost
assert_template_fails port-out-of-range "server.addr port must be between 1 and 65535" \
  -f "$VALUES_FILE" \
  --set server.addr=0.0.0.0:70000
assert_template_fails short-migrator-deadline "dbmigrator.job.activeDeadlineSeconds must be at least 900" \
  -f "$VALUES_FILE" \
  --set dbmigrator.job.activeDeadlineSeconds=600
assert_template_fails pdb-without-bounds "server.deploy.podDisruptionBudget requires minAvailable or maxUnavailable" \
  -f "$VALUES_FILE" \
  --set server.deploy.podDisruptionBudget.maxUnavailable=null
assert_template_fails metrics-hostname-addr "server.metrics.addr must be an IP socket address" \
  -f "$VALUES_FILE" \
  --set server.metrics.enabled=true \
  --set server.metrics.addr=localhost:9090
assert_template_fails probe-multiple-handlers "server.deploy.livenessProbe must use a single handler" \
  -f "$VALUES_FILE" \
  --set server.deploy.livenessProbe.tcpSocket.port=http
assert_template_fails hpa-without-targets "server.deploy.autoscaling requires targetCPUUtilizationPercentage or targetMemoryUtilizationPercentage" \
  -f "$VALUES_FILE" \
  --set server.deploy.autoscaling.enabled=true \
  --set server.deploy.autoscaling.targetCPUUtilizationPercentage=null
assert_template_fails hpa-without-max-replicas "redirector.deploy.autoscaling.maxReplicas is required" \
  -f "$VALUES_FILE" \
  --set redirector.enabled=true \
  --set redirector.deploy.autoscaling.enabled=true \
  --set redirector.deploy.autoscaling.maxReplicas=null
assert_template_fails hpa-min-above-max "server.deploy.autoscaling.minReplicas cannot exceed maxReplicas" \
  -f "$VALUES_FILE" \
  --set server.deploy.autoscaling.enabled=true \
  --set server.deploy.autoscaling.minReplicas=5

echo "All Helm chart checks passed."
