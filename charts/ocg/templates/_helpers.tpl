{{/*
Expand the name of the chart.
*/}}
{{- define "chart.name" -}}
{{- default .Chart.Name .Values.nameOverride | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Create a default fully qualified app name.
We truncate at 63 chars because some Kubernetes name fields are limited to this (by the DNS naming spec).
If release name contains chart name it will be used as a full name.
*/}}
{{- define "chart.fullname" -}}
{{- if .Values.fullnameOverride -}}
{{- .Values.fullnameOverride | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- $name := default .Chart.Name .Values.nameOverride -}}
{{- if contains $name .Release.Name -}}
{{- .Release.Name | trunc 63 | trimSuffix "-" -}}
{{- else -}}
{{- printf "%s-%s" .Release.Name $name | trunc 63 | trimSuffix "-" -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/*
Create chart name and version as used by the chart label.
*/}}
{{- define "chart.chart" -}}
{{- printf "%s-%s" .Chart.Name .Chart.Version | replace "+" "_" | trunc 63 | trimSuffix "-" -}}
{{- end -}}

{{/*
Common labels
*/}}
{{- define "chart.labels" -}}
helm.sh/chart: {{ include "chart.chart" . }}
{{ include "chart.selectorLabels" . }}
{{- if .Chart.AppVersion }}
app.kubernetes.io/version: {{ .Chart.AppVersion | quote }}
{{- end }}
app.kubernetes.io/managed-by: {{ .Release.Service }}
{{- end -}}

{{/*
Selector labels
*/}}
{{- define "chart.selectorLabels" -}}
app.kubernetes.io/name: {{ include "chart.name" . }}
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end -}}

{{/*
Kubernetes version
Built-in object .Capabilities.KubeVersion.Minor can provide non-number output
For example on GKE it returns "15+" instead of "15"
*/}}
{{- define "chart.KubernetesVersion" -}}
{{- $minorVersion := .Capabilities.KubeVersion.Minor | regexFind "[0-9]+" -}}
{{- printf "%s.%s" .Capabilities.KubeVersion.Major $minorVersion -}}
{{- end -}}

{{/*
Kubernetes resource name prefix
Using the prefix allows deploying multiple instances of the Chart in a single Kubernetes namespace.
If the dynamic resource name prefix is disabled, this template results in an empty string.
As described in `chart.fullname`, the length limit for some resource names is 63.
Therefore, we truncate the prefix to have a max-length of 44 to respect this limit considering the
longest resource name ("db-migrator-install" = 19 chars).
*/}}
{{- define "chart.resourceNamePrefix" -}}
{{- if .Values.dynamicResourceNamePrefixEnabled -}}
{{- (include "chart.fullname" .) | trunc 43 | trimSuffix "-" | printf "%s-" -}}
{{- end -}}
{{- end -}}

{{/*
Provide an init container to verify the database is accessible
*/}}
{{- define "chart.checkDbIsReadyInitContainer" -}}
{{- $securityContext := default (dict) .Values.checkDbIsReadyInitContainer.securityContext }}
name: check-db-ready
{{ if .Values.postgresql.image.registry -}}
image: {{ .Values.postgresql.image.registry }}/{{ .Values.postgresql.image.repository }}:{{ .Values.postgresql.image.tag }}
{{- else -}}
image: {{ .Values.postgresql.image.repository }}:{{ .Values.postgresql.image.tag }}
{{- end }}
imagePullPolicy: {{ .Values.pullPolicy }}
env:
  - name: PGHOST
    value: {{ default (printf "%s-postgresql.%s" .Release.Name .Release.Namespace) .Values.db.host }}
  - name: PGPORT
    value: "{{ .Values.db.port }}"
  - name: PGUSER
    value: "{{ .Values.db.user }}"
{{- if $securityContext }}
securityContext:{{- toYaml $securityContext | nindent 2 }}
{{- else }}
securityContext: {}
{{- end }}
command: ['sh', '-c', 'until pg_isready; do echo waiting for database; sleep 2; done;']
{{- end -}}

{{/*
Validate database TLS configuration consistency
*/}}
{{- define "chart.validateDbConfig" -}}
{{- $sslMode := lower (.Values.db.sslMode | default "") -}}
{{- $tls := .Values.db.tls | default dict -}}
{{- $tlsCaCert := $tls.caCert | default "" -}}
{{- $tlsMode := $tls.mode | default "none" -}}
{{- if not (has $sslMode (list "disable" "prefer" "require")) -}}
{{- fail "db.sslMode must be one of disable, prefer or require" -}}
{{- end -}}
{{- if not (has $tlsMode (list "none" "verify-ca" "verify-full")) -}}
{{- fail "db.tls.mode must be one of none, verify-ca or verify-full" -}}
{{- end -}}
{{- if and (eq $tlsMode "none") $tlsCaCert -}}
{{- fail "db.tls.caCert requires db.tls.mode verify-ca or verify-full" -}}
{{- end -}}
{{- if and (ne $tlsMode "none") (not $tlsCaCert) -}}
{{- fail "db.tls.caCert is required when db.tls.mode enables certificate verification" -}}
{{- end -}}
{{- if and (ne $tlsMode "none") (ne $sslMode "require") -}}
{{- fail "db.sslMode must be require when db.tls.mode enables certificate verification" -}}
{{- end -}}
{{- end -}}

{{/*
Renders a value that contains template.
Usage:
{{ include "chart.tplvalues.render" ( dict "value" .Values.path.to.the.Value "context" $) }}
*/}}
{{- define "chart.tplvalues.render" -}}
{{- if typeIs "string" .value }}
  {{- tpl .value .context }}
{{- else }}
  {{- tpl (.value | toYaml) .context }}
{{- end }}
{{- end -}}

{{/*
Extract the port from a listen address such as 0.0.0.0:9000 or [::]:9000.
Usage:
{{ include "chart.addrPort" (dict "addr" .Values.server.addr "key" "server.addr") }}
*/}}
{{- define "chart.addrPort" -}}
{{- $addr := .addr | toString -}}
{{- if not (regexMatch "^(\\[[^\\]]+\\]|[^:\\[\\]]+):[0-9]+$" $addr) -}}
{{- fail (printf "%s must be an address with a port, like 0.0.0.0:9000" .key) -}}
{{- end -}}
{{- $port := regexFind "[0-9]+$" $addr -}}
{{- if or (hasPrefix "0" $port) (gt (atoi $port) 65535) -}}
{{- fail (printf "%s port must be between 1 and 65535" .key) -}}
{{- end -}}
{{- $port = atoi $port -}}
{{- $port -}}
{{- end -}}

{{/*
Provide an init container that waits for the install migrator Job to complete.
kubectl writes its discovery cache under $HOME (/ in this image), so it is moved
to the tmp emptyDir volume to keep the root filesystem read-only.
*/}}
{{- define "chart.checkDbMigratorRunInitContainer" -}}
{{- $kubeVersion := include "chart.KubernetesVersion" . -}}
{{- $kubectlImageVersion := ternary "1.33" $kubeVersion (semverCompare ">=1.34.0-0" (printf "%s.0" $kubeVersion)) -}}
name: check-dbmigrator-run
image: "docker.io/bitnamilegacy/kubectl:{{ $kubectlImageVersion }}"
imagePullPolicy: IfNotPresent
{{- with .Values.checkDbIsReadyInitContainer.securityContext }}
securityContext:
  {{- toYaml . | nindent 2 }}
{{- end }}
volumeMounts:
  - name: tmp
    mountPath: /tmp
command: ['kubectl', 'wait', '--cache-dir=/tmp/.kube', '--namespace={{ .Release.Namespace }}', '--for=condition=complete', 'job/{{ include "chart.resourceNamePrefix" . }}dbmigrator-install', '--timeout=60s']
{{- end -}}

{{/*
Render a Deployment strategy, dropping rollingUpdate when the type is Recreate
(Helm merges user values over the default rollingUpdate block).
Usage:
{{ include "chart.deploymentStrategy" .Values.server.deploy.strategy }}
*/}}
{{- define "chart.deploymentStrategy" -}}
{{- $strategy := . -}}
{{- if eq (toString $strategy.type) "Recreate" -}}
{{- $strategy = omit $strategy "rollingUpdate" -}}
{{- end -}}
{{- toYaml $strategy -}}
{{- end -}}

{{/*
Provide a PodDisruptionBudget for a component Deployment (minAvailable takes
precedence over maxUnavailable when both are set).
Usage:
{{ include "chart.podDisruptionBudget" (dict "component" "server" "config" .Values.server.deploy.podDisruptionBudget "context" $) }}
*/}}
{{- define "chart.podDisruptionBudget" -}}
{{- $config := .config -}}
{{- $hasMinAvailable := and (not (kindIs "invalid" $config.minAvailable)) (ne (toString $config.minAvailable) "") -}}
{{- $hasMaxUnavailable := and (not (kindIs "invalid" $config.maxUnavailable)) (ne (toString $config.maxUnavailable) "") -}}
{{- if not (or $hasMinAvailable $hasMaxUnavailable) -}}
{{- fail (printf "%s.deploy.podDisruptionBudget requires minAvailable or maxUnavailable" .component) -}}
{{- end -}}
apiVersion: policy/v1
kind: PodDisruptionBudget
metadata:
  name: {{ include "chart.resourceNamePrefix" .context }}{{ .component }}
  labels:
    app.kubernetes.io/component: {{ .component }}
    {{- include "chart.labels" .context | nindent 4 }}
spec:
  {{- if $hasMinAvailable }}
  minAvailable: {{ $config.minAvailable }}
  {{- else }}
  maxUnavailable: {{ $config.maxUnavailable }}
  {{- end }}
  selector:
    matchLabels:
      app.kubernetes.io/component: {{ .component }}
      {{- include "chart.selectorLabels" .context | nindent 6 }}
{{- end -}}

{{/*
Provide a HorizontalPodAutoscaler for a component Deployment.
Usage:
{{ include "chart.horizontalPodAutoscaler" (dict "component" "server" "config" .Values.server.deploy.autoscaling "context" $) }}
*/}}
{{- define "chart.horizontalPodAutoscaler" -}}
{{- $config := .config -}}
{{- $cpu := $config.targetCPUUtilizationPercentage -}}
{{- $memory := $config.targetMemoryUtilizationPercentage -}}
{{- $minReplicas := int (required (printf "%s.deploy.autoscaling.minReplicas is required" .component) $config.minReplicas) -}}
{{- $maxReplicas := int (required (printf "%s.deploy.autoscaling.maxReplicas is required" .component) $config.maxReplicas) -}}
{{- if not (or $cpu $memory) -}}
{{- fail (printf "%s.deploy.autoscaling requires targetCPUUtilizationPercentage or targetMemoryUtilizationPercentage" .component) -}}
{{- end -}}
{{- if or (and $cpu (le (int $cpu) 0)) (and $memory (le (int $memory) 0)) -}}
{{- fail (printf "%s.deploy.autoscaling utilization targets must be positive" .component) -}}
{{- end -}}
{{- if lt $minReplicas 1 -}}
{{- fail (printf "%s.deploy.autoscaling.minReplicas must be at least 1" .component) -}}
{{- end -}}
{{- if gt $minReplicas $maxReplicas -}}
{{- fail (printf "%s.deploy.autoscaling.minReplicas cannot exceed maxReplicas" .component) -}}
{{- end -}}
apiVersion: autoscaling/v2
kind: HorizontalPodAutoscaler
metadata:
  name: {{ include "chart.resourceNamePrefix" .context }}{{ .component }}
  labels:
    app.kubernetes.io/component: {{ .component }}
    {{- include "chart.labels" .context | nindent 4 }}
spec:
  scaleTargetRef:
    apiVersion: apps/v1
    kind: Deployment
    name: {{ include "chart.resourceNamePrefix" .context }}{{ .component }}
  minReplicas: {{ $minReplicas }}
  maxReplicas: {{ $maxReplicas }}
  metrics:
    {{- if $cpu }}
    - type: Resource
      resource:
        name: cpu
        target:
          type: Utilization
          averageUtilization: {{ int $cpu }}
    {{- end }}
    {{- if $memory }}
    - type: Resource
      resource:
        name: memory
        target:
          type: Utilization
          averageUtilization: {{ int $memory }}
    {{- end }}
{{- end -}}

{{/*
Return the server internal metrics port, validating it does not reuse the HTTP port.
*/}}
{{- define "chart.serverMetricsPort" -}}
{{- $httpPort := include "chart.addrPort" (dict "addr" .Values.server.addr "key" "server.addr") -}}
{{- $metricsPort := include "chart.addrPort" (dict "addr" .Values.server.metrics.addr "key" "server.metrics.addr") -}}
{{- if not (regexMatch "^([0-9]{1,3}(\\.[0-9]{1,3}){3}|\\[[0-9A-Fa-f:.]+\\]):[0-9]+$" (.Values.server.metrics.addr | toString)) -}}
{{- fail "server.metrics.addr must be an IP socket address, like 0.0.0.0:9090 or [::]:9090" -}}
{{- end -}}
{{- if eq $httpPort $metricsPort -}}
{{- fail "server.metrics.addr port must differ from the server.addr port" -}}
{{- end -}}
{{- $metricsPort -}}
{{- end -}}

{{/*
Validate that each probe in a deployment configuration uses a single handler
(Helm merges overrides into the default handler instead of replacing it).
Usage:
{{ include "chart.validateProbes" (dict "component" "server" "deploy" .Values.server.deploy) }}
*/}}
{{- define "chart.validateProbes" -}}
{{- $component := .component -}}
{{- range $probeName := list "livenessProbe" "readinessProbe" "startupProbe" -}}
{{- $probe := get $.deploy $probeName | default dict -}}
{{- $handlers := 0 -}}
{{- range $handler := list "exec" "grpc" "httpGet" "tcpSocket" -}}
{{- if get $probe $handler -}}
{{- $handlers = add1 $handlers -}}
{{- end -}}
{{- end -}}
{{- if gt $handlers 1 -}}
{{- fail (printf "%s.deploy.%s must use a single handler (set the default handler to null when overriding it)" $component $probeName) -}}
{{- end -}}
{{- end -}}
{{- end -}}

{{/*
Provide a NetworkPolicy restricting ingress to a component's HTTP port and,
optionally, its metrics port. Egress is isolated only when egress rules are set.
Usage:
{{ include "chart.networkPolicy" (dict "component" "server" "config" .Values.server.networkPolicy "metrics" true "context" $) }}
*/}}
{{- define "chart.networkPolicy" -}}
{{- $config := .config -}}
apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata:
  name: {{ include "chart.resourceNamePrefix" .context }}{{ .component }}
  labels:
    app.kubernetes.io/component: {{ .component }}
    {{- include "chart.labels" .context | nindent 4 }}
spec:
  podSelector:
    matchLabels:
      app.kubernetes.io/component: {{ .component }}
      {{- include "chart.selectorLabels" .context | nindent 6 }}
  policyTypes:
    - Ingress
    {{- if $config.egress }}
    - Egress
    {{- end }}
  ingress:
    - ports:
        - port: http
          protocol: TCP
      {{- with $config.ingressFrom }}
      from:
        {{- include "chart.tplvalues.render" (dict "value" . "context" $.context) | nindent 8 }}
      {{- end }}
    {{- if .metrics }}
    - ports:
        - port: metrics
          protocol: TCP
      {{- with $config.metricsFrom }}
      from:
        {{- include "chart.tplvalues.render" (dict "value" . "context" $.context) | nindent 8 }}
      {{- end }}
    {{- end }}
  {{- with $config.egress }}
  egress:
    {{- include "chart.tplvalues.render" (dict "value" . "context" $.context) | nindent 4 }}
  {{- end }}
{{- end -}}

{{/*
Validate the database migrator Job bounds.
*/}}
{{- define "chart.validateDbMigratorJob" -}}
{{- $activeDeadlineSeconds := .Values.dbmigrator.job.activeDeadlineSeconds -}}
{{- if and (not (kindIs "invalid" $activeDeadlineSeconds)) (lt (int64 $activeDeadlineSeconds) 900) -}}
{{- fail "dbmigrator.job.activeDeadlineSeconds must be at least 900 (or null to disable it)" -}}
{{- end -}}
{{- end -}}
