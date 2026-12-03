import { html } from "lit";
import { LitWrapper } from "/static/js/common/lit-wrapper.js";
import {
  validateMeetingRequest,
  parseMeetingDateTime,
  MIN_MEETING_MINUTES,
  MAX_MEETING_MINUTES,
  DEFAULT_MEETING_PROVIDER,
} from "/static/js/dashboard/group/meeting-validations.js";
import {
  getCommonAlertOptions,
  showErrorAlert,
  showInfoAlert,
  showSuccessAlert,
} from "/static/js/common/alerts.js";
import { resolveEventTimezone } from "/static/js/common/datetime.js";
import { ocgFetch } from "/static/js/common/fetch.js";
import {
  MEETING_RECORDING_RAW_URLS_LEGEND,
  MEETING_RECORDING_URL_LEGEND,
  MEETING_RECORDING_VISIBILITY_LEGEND,
} from "/static/js/common/meeting-recording.js";
import { getElementById } from "/static/js/common/dom.js";
import { clearTimeoutId, replaceTimeout } from "/static/js/common/timers.js";
import { resolveUrl } from "/static/js/common/url-utils.js";
import { parseJsonAttribute } from "/static/js/common/utils.js";
import "/static/js/common/multiple-inputs.js";

/**
 * Online event details component for managing meeting information. Supports
 * manual URL entry and automatic meeting creation modes.
 * @extends LitWrapper
 */
export class OnlineEventDetails extends LitWrapper {
  static properties = {
    kind: { type: String },
    meetingJoinInstructions: {
      type: String,
      attribute: "meeting-join-instructions",
      converter: {
        fromAttribute: (value) => parseJsonAttribute(value, value || ""),
      },
    },
    meetingJoinUrl: { type: String, attribute: "meeting-join-url" },
    meetingRecordingUrl: { type: String, attribute: "meeting-recording-url" },
    meetingRecordingRequested: {
      type: Boolean,
      attribute: "meeting-recording-requested",
      converter: {
        fromAttribute: (value) => value !== "false",
      },
    },
    meetingRequested: { type: Boolean, attribute: "meeting-requested" },
    eventPast: { type: Boolean, attribute: "event-past" },
    eventUnpublished: { type: Boolean, attribute: "event-unpublished" },
    meetingHosts: {
      type: Array,
      attribute: "meeting-hosts",
      converter: {
        fromAttribute: (value) => parseJsonAttribute(value, []),
      },
    },
    startsAt: { type: String, attribute: "starts-at" },
    endsAt: { type: String, attribute: "ends-at" },
    meetingInSync: { type: Boolean, attribute: "meeting-in-sync" },
    meetingPassword: { type: String, attribute: "meeting-password" },
    meetingError: { type: String, attribute: "meeting-error" },
    meetingStarted: { type: Boolean, attribute: "meeting-started" },
    retryUrl: { type: String, attribute: "retry-url" },
    fieldNamePrefix: { type: String, attribute: "field-name-prefix" },
    meetingProviderId: { type: String, attribute: "meeting-provider-id" },
    meetingRecordingRawUrls: {
      type: Array,
      attribute: "meeting-recording-raw-urls",
      converter: {
        fromAttribute: (value) => parseJsonAttribute(value, []),
      },
    },
    meetingRecordingPublished: {
      type: Boolean,
      attribute: "meeting-recording-published",
      converter: {
        fromAttribute: (value) => value !== "false",
      },
    },
    meetingMaxParticipants: {
      type: Object,
      attribute: "meeting-max-participants",
      converter: {
        fromAttribute: (value) => parseJsonAttribute(value, {}),
      },
    },
    _mode: { type: String, state: true },
    _joinInstructions: { type: String, state: true },
    _joinUrl: { type: String, state: true },
    _recordingUrl: { type: String, state: true },
    _recordingPublished: { type: Boolean, state: true },
    _rawRecordingUrls: { type: Array, state: true },
    _recordingRequested: { type: Boolean, state: true },
    _createMeeting: { type: Boolean, state: true },
    _providerId: { type: String, state: true },
    _hosts: { type: Array, state: true },
    _capacityWarning: { type: String, state: true },
    _retrying: { type: Boolean, state: true },
    disabled: { type: Boolean },
  };

  constructor() {
    super();
    this.kind = "virtual";
    this.meetingJoinInstructions = "";
    this.meetingJoinUrl = "";
    this.meetingRecordingUrl = "";
    this.meetingRecordingRequested = true;
    this.meetingRequested = false;
    this.eventPast = false;
    this.eventUnpublished = false;
    this.meetingHosts = [];
    this.startsAt = "";
    this.endsAt = "";
    this.meetingInSync = false;
    this.meetingPassword = "";
    this.meetingError = "";
    this.meetingStarted = false;
    this.retryUrl = "";
    this.fieldNamePrefix = "";
    this.meetingProviderId = DEFAULT_MEETING_PROVIDER;
    this.meetingRecordingRawUrls = [];
    this.meetingRecordingPublished = false;
    this.meetingMaxParticipants = {};

    this._mode = "manual";
    this._joinInstructions = "";
    this._joinUrl = "";
    this._recordingUrl = "";
    this._recordingPublished = false;
    this._rawRecordingUrls = [];
    this._recordingRequested = true;
    this._createMeeting = false;
    this._providerId = DEFAULT_MEETING_PROVIDER;
    this._hosts = [];
    this._capacityWarning = "";
    this._retrying = false;
    this.disabled = false;
    this._initializedFromProps = false;
    this._startedInAutomaticMode = false;
    this._manualJoinUrl = "";
    this._manualRecordingUrl = "";
    this._automaticRecordingUrl = "";
    this._automaticRecordingEdited = false;
    this._capacityField = null;
    this._capacityInputHandler = () => this._handleCapacityInput();
    this._ticketTypesChangeHandler = () => this._handleCapacityInput();
    this._hostsInputTimeoutId = 0;
    this._retryAbortController = null;
  }

  connectedCallback() {
    super.connectedCallback();

    this._capacityField = getElementById(document, "capacity");
    this._capacityField?.addEventListener("input", this._capacityInputHandler);
    document.addEventListener("ticket-types-changed", this._ticketTypesChangeHandler);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._capacityField?.removeEventListener("input", this._capacityInputHandler);
    this._capacityField = null;
    document.removeEventListener("ticket-types-changed", this._ticketTypesChangeHandler);
    this._hostsInputTimeoutId = clearTimeoutId(this._hostsInputTimeoutId);
    this._retryAbortController?.abort();
    this._retryAbortController = null;
  }

  willUpdate() {
    if (this._initializedFromProps) {
      return;
    }
    const startsInAutomaticMode = this.meetingRequested || this.meetingInSync;
    this._startedInAutomaticMode = startsInAutomaticMode;
    this._manualJoinUrl = startsInAutomaticMode ? "" : this.meetingJoinUrl || "";
    this._manualRecordingUrl = startsInAutomaticMode ? "" : this.meetingRecordingUrl || "";
    this._automaticRecordingUrl = startsInAutomaticMode ? this.meetingRecordingUrl || "" : "";
    this._joinInstructions = this.meetingJoinInstructions || "";
    this._joinUrl = this._manualJoinUrl;
    this._recordingUrl = startsInAutomaticMode ? this._automaticRecordingUrl : this._manualRecordingUrl;
    this._recordingPublished = this.meetingRecordingPublished === true;
    this._rawRecordingUrls = Array.isArray(this.meetingRecordingRawUrls)
      ? [...this.meetingRecordingRawUrls]
      : [];
    this._recordingRequested = this.meetingRecordingRequested !== false;
    this._createMeeting = this.meetingRequested;
    this._providerId = this.meetingProviderId || DEFAULT_MEETING_PROVIDER;
    this._hosts = Array.isArray(this.meetingHosts) ? [...this.meetingHosts] : [];
    this._mode = startsInAutomaticMode ? "automatic" : "manual";
    this._checkMeetingCapacity();
    this._initializedFromProps = true;
  }

  /**
   * Called after first render to initialize sub-components.
   */
  firstUpdated() {
    this._initializeHostsInput();
  }

  updated(changedProperties) {
    // Keep mode radios in sync with _mode because Lit skips .checked when the bound boolean did not change.
    this._syncModeInputs();

    // Reinitialize hosts input when switching to automatic mode or when create meeting is toggled
    if (changedProperties.has("_mode") || changedProperties.has("_createMeeting")) {
      if (this._mode === "automatic" && this._createMeeting) {
        // Wait for next render cycle to ensure the input element exists
        this._hostsInputTimeoutId = replaceTimeout(
          this._hostsInputTimeoutId,
          () => {
            this._hostsInputTimeoutId = 0;
            this._initializeHostsInput();
          },
          0,
        );
      }
      this._checkMeetingCapacity();
    }
  }

  /**
   * Updates the meeting capacity warning when the event capacity changes.
   * @private
   */
  _handleCapacityInput() {
    this._checkMeetingCapacity();
    this.requestUpdate();
  }

  /**
   * Initializes the meeting hosts input component with existing data.
   * @private
   */
  _initializeHostsInput() {
    const hostsInput = getElementById(this.renderRoot, "meeting-hosts-input");

    if (hostsInput && this._hosts.length > 0) {
      // Convert plain string array to the format MultipleInputs expects: {id, value}
      const formattedItems = this._hosts.map((host, index) => ({
        id: index,
        value: host,
      }));
      hostsInput.items = formattedItems;
    }
  }

  /**
   * Gets the form field name with optional prefix for session arrays.
   * @param {string} fieldName - Base field name
   * @returns {string} Prefixed field name if prefix exists, otherwise base name
   */
  _getFieldName(fieldName) {
    return this.fieldNamePrefix ? `${this.fieldNamePrefix}[${fieldName}]` : fieldName;
  }

  /**
   * Checks if the component is being used in a session context.
   * @returns {boolean} True if used for a session, false for a full event.
   * @private
   */
  _isSession() {
    return this.fieldNamePrefix.startsWith("sessions");
  }

  /**
   * Checks whether join instructions should be rendered.
   * @returns {boolean} True when instructions are supported.
   * @private
   */
  _supportsJoinInstructions() {
    return true;
  }

  /**
   * Returns the appropriate legend text for the meeting hosts input based on
   * whether this is a session or full event context.
   * @returns {string} Legend text explaining default meeting hosts behavior.
   * @private
   */
  _getMeetingHostsLegend() {
    if (this._isSession()) {
      return "By default, hosts and session speakers are included in this host email list. Add extra emails when needed (optional). These emails are saved for coordination and are not assigned as Zoom hosts automatically.";
    }
    return "By default, hosts and event speakers are included in this host email list. Add extra emails when needed (optional). These emails are saved for coordination and are not assigned as Zoom hosts automatically.";
  }

  /**
   * Shows confirmation dialog when switching from automatic to manual mode.
   * @returns {Promise<boolean>} True if user confirms, false if cancelled
   */
  async _confirmModeSwitch() {
    const result = await Swal.fire({
      text: "Switching to manual mode will delete the automatically created meeting. This action cannot be undone. Do you want to continue?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Yes, switch to manual",
      cancelButtonText: "No, keep automatic",
      ...getCommonAlertOptions(),
      position: "center",
      backdrop: true,
    });
    return result.isConfirmed;
  }

  /**
   * Shows confirmation dialog when switching from manual to automatic mode.
   * @returns {Promise<boolean>} True if user confirms, false if cancelled
   */
  async _confirmManualToAutomaticSwitch() {
    const result = await Swal.fire({
      text: "Switching to automatic mode will replace the current meeting link. Do you want to continue?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Yes, switch to automatic",
      cancelButtonText: "No, keep manual",
      ...getCommonAlertOptions(),
      position: "center",
      backdrop: true,
    });
    return result.isConfirmed;
  }

  /**
   * Shows confirmation dialog when a change would disable automatic meetings.
   * @returns {Promise<boolean>} True if user confirms, false if cancelled
   */
  async _confirmAutomaticDisable() {
    const result = await Swal.fire({
      text: "This change will disable automatic meeting creation. Do you want to continue?",
      icon: "warning",
      showCancelButton: true,
      confirmButtonText: "Yes, disable automatic",
      cancelButtonText: "No, keep settings",
      ...getCommonAlertOptions(),
      position: "center",
      backdrop: true,
    });
    return result.isConfirmed;
  }

  /**
   * Checks whether an automatically managed provider meeting already exists.
   * @returns {boolean} True if this meeting started in automatic mode and has a provider join URL or password
   */
  _hasExistingMeeting() {
    return (
      this._startedInAutomaticMode && Boolean(resolveUrl(this.meetingJoinUrl) || this.meetingPassword?.trim())
    );
  }

  /**
   * Checks if confirmation is needed before disabling automatic meetings.
   * @returns {boolean} True if a provider meeting exists or hosts were added
   */
  _needsDisableConfirmation() {
    return this._mode === "automatic" && (this._hasExistingMeeting() || this._hosts.length > 0);
  }

  /**
   * Emits event when user cancels a change that would disable automatic meetings.
   * @param {string} property - The property that triggered the conflict
   */
  _emitMeetingModeConflict(property) {
    this.dispatchEvent(
      new CustomEvent("meeting-mode-conflict", {
        bubbles: true,
        composed: true,
        detail: { property },
      }),
    );
  }

  /**
   * Disables automatic meeting mode and switches to manual.
   */
  _disableAutomaticMode() {
    this._mode = "manual";
    this._createMeeting = false;
  }

  /**
   * Tries to set event kind, showing confirmation if it would disable automatic meetings.
   * @param {string} value - The new kind value
   * @returns {Promise<boolean>} True if the change was accepted
   */
  async trySetKind(value) {
    if (this.disabled) {
      return false;
    }
    const wouldDisable = value === "in-person" && this._mode === "automatic" && this._createMeeting;

    if (wouldDisable && this._needsDisableConfirmation()) {
      const confirmed = await this._confirmAutomaticDisable();
      if (!confirmed) {
        this._emitMeetingModeConflict("kind");
        return false;
      }
      this._disableAutomaticMode();
    } else if (wouldDisable) {
      this._disableAutomaticMode();
    }

    this.kind = value;
    return true;
  }

  /**
   * Renders a selectable mode card.
   * @param {object} option Card data
   * @returns {import('lit').TemplateResult} Mode card element
   */
  _renderModeOption(option) {
    const isSelected = this._mode === option.value;
    const isDisabled = this.disabled || option.disabled;
    const cardClasses = [
      "rounded-xl border transition p-4 md:p-5 flex",
      isDisabled
        ? "border-stone-300 border-dashed bg-stone-50 cursor-not-allowed"
        : isSelected
          ? "border-primary-edge-muted ring-2 ring-primary-edge-faint bg-surface"
          : "border-stone-200 bg-surface hover:border-primary-edge-soft hover:shadow-sm",
    ].join(" ");
    const radioClasses = [
      "relative flex h-5 w-5 items-center justify-center rounded-full border",
      isDisabled ? "border-stone-300 bg-stone-100" : isSelected ? "border-primary-edge" : "border-stone-300",
    ].join(" ");
    const titleClasses = ["text-base font-semibold", isDisabled ? "text-stone-500" : "text-stone-900"].join(
      " ",
    );
    const descriptionClasses = ["form-legend", isDisabled ? "text-stone-500" : ""].join(" ");
    const reasonClasses = ["form-legend", isDisabled ? "text-stone-600" : ""].join(" ");

    // Positioned label keeps the sr-only (absolute) radio inside the scrolling container, so
    // focusing it never scrolls an outer overflow-hidden ancestor such as a modal card.
    return html`
      <label class="relative block" aria-disabled="${isDisabled ? "true" : "false"}">
        <input
          type="radio"
          class="sr-only"
          value="${option.value}"
          .checked="${isSelected}"
          ?disabled="${isDisabled}"
          @change="${this._handleModeChange}"
        />
        <div class="${cardClasses}">
          <div class="flex items-start gap-3">
            <span class="mt-1 inline-flex">
              <span class="${radioClasses}">
                ${
                  isSelected
                    ? html`<span
                        class="h-2.5 w-2.5 rounded-full ${isDisabled ? "bg-stone-400" : "bg-primary-fg"}"
                      ></span>`
                    : ""
                }
              </span>
            </span>
            <div class="space-y-1">
              <div class="${titleClasses}">${option.title}</div>
              <p class="${descriptionClasses}">${option.description}</p>
              ${option.note ? html`<p class="${reasonClasses} mt-2">${option.note}</p>` : ""}
              ${
                option.reasons && option.reasons.length > 0
                  ? html`
                      <p class="${reasonClasses} mt-2">${option.reasonsIntro}</p>
                      ${
                        option.requirementsHelper
                          ? html`<p class="${reasonClasses} mt-1">${option.requirementsHelper}</p>`
                          : ""
                      }
                      <ul class="list-disc list-inside ${reasonClasses} mt-1">
                        ${option.reasons.map((r) => html`<li>${r}</li>`)}
                      </ul>
                    `
                  : ""
              }
            </div>
          </div>
        </div>
      </label>
    `;
  }

  /**
   * Handles radio button change for mode selection.
   * @param {Event} event - Change event from radio input
   */
  async _handleModeChange(event) {
    if (this.disabled) {
      event.preventDefault();
      this._syncModeInputs();
      return;
    }
    const newMode = event.target.value;

    if (newMode === this._mode) {
      return;
    }

    if (newMode === "manual" && this._mode === "automatic") {
      // Switching away from automatic can detach or discard provider-managed data.
      // Ask for deletion confirmation whenever a provider meeting already exists.
      if (this._hasExistingMeeting()) {
        const confirmed = await this._confirmModeSwitch();
        if (!confirmed) {
          this.requestUpdate();
          return;
        }
      } else if (this._needsDisableConfirmation()) {
        const confirmed = await this._confirmAutomaticDisable();
        if (!confirmed) {
          this.requestUpdate();
          return;
        }
      }

      this._mode = "manual";
      // Restore the last manual values after automatic mode cleared the form fields.
      this._createMeeting = false;
      this._joinUrl = this._manualJoinUrl;
      this._automaticRecordingUrl = this._recordingUrl;
      if (this._automaticRecordingEdited && !this._manualRecordingUrl) {
        this._manualRecordingUrl = this._automaticRecordingUrl;
      }
      this._recordingUrl = this._manualRecordingUrl;
    } else if (newMode === "automatic" && this._mode === "manual") {
      const availability = this._getAutomaticAvailability();
      if (!availability.allowed) {
        showInfoAlert(availability.reasons[0] || "Cannot enable automatic meetings.");
        this.requestUpdate();
        return;
      }

      if (this.meetingInSync) {
        const confirmed = await this._confirmManualToAutomaticSwitch();
        if (!confirmed) {
          this.requestUpdate();
          return;
        }
      }
      this._mode = "automatic";
      // Preserve manual values so canceling automatic mode can restore them later.
      this._joinInstructions = "";
      this._manualJoinUrl = this._joinUrl;
      this._manualRecordingUrl = this._recordingUrl;
      this._joinUrl = "";
      if (this._manualRecordingUrl) {
        this._automaticRecordingUrl = this._manualRecordingUrl;
      }
      this._recordingUrl = this._automaticRecordingUrl;
      this._createMeeting = true;
    } else {
      this._mode = newMode;
    }

    this.requestUpdate();
  }

  /**
   * Synchronizes the mode radio inputs' DOM checked state with `_mode`.
   * @private
   */
  _syncModeInputs() {
    for (const input of this.renderRoot.querySelectorAll('input[type="radio"]')) {
      input.checked = input.value === this._mode;
    }
  }

  /**
   * Handles input change for meeting URL.
   * @param {Event} event - Input event
   */
  _handleJoinUrlChange(event) {
    if (this.disabled) return;
    this._joinUrl = event.target.value;
    this._manualJoinUrl = this._joinUrl;
  }

  /**
   * Handles input change for meeting join instructions.
   * @param {Event} event - Input event
   */
  _handleJoinInstructionsChange(event) {
    if (this.disabled) return;
    this._joinInstructions = event.target.value;
  }

  /**
   * Handles input change for recording URL.
   * @param {Event} event - Input event
   */
  _handleRecordingUrlChange(event) {
    if (this.disabled) return;
    this._recordingUrl = event.target.value;
    if (this._mode === "automatic") {
      this._automaticRecordingUrl = this._recordingUrl;
      this._automaticRecordingEdited = true;
      return;
    }
    this._manualRecordingUrl = this._recordingUrl;
  }

  /**
   * Copies a raw provider recording URL to the clipboard.
   * @param {string} rawRecordingUrl - Provider recording URL to copy
   * @private
   */
  async _handleRawRecordingCopy(rawRecordingUrl) {
    try {
      await navigator.clipboard.writeText(rawRecordingUrl);
      showInfoAlert("Recording URL copied to clipboard.");
    } catch {
      showErrorAlert("Failed to copy recording URL. Please try again.");
    }
  }

  /**
   * Opens a raw provider recording URL in a new browser tab.
   * @param {string} rawRecordingUrl - Provider recording URL to open
   * @private
   */
  _handleRawRecordingOpen(rawRecordingUrl) {
    window.open(rawRecordingUrl, "_blank", "noopener,noreferrer");
  }

  /**
   * Handles the public recording visibility toggle.
   * @param {Event} event - Change event
   */
  _handleRecordingPublishedChange(event) {
    if (this.disabled) return;
    this._recordingPublished = event.target.checked;
  }

  /**
   * Handles the automatic recording request toggle.
   * @param {Event} event - Change event
   */
  _handleRecordingRequestedChange(event) {
    if (this.disabled) return;
    this._recordingRequested = event.target.checked;
  }

  /**
   * Evaluates whether an automatic meeting can be requested from current fields.
   * @returns {{allowed: boolean, reasons: Array<string>}} Availability state
   * @private
   */
  _getAutomaticAvailability() {
    if (this.disabled) {
      return { allowed: false, reasons: [] };
    }

    const reasons = [];

    if (this.eventPast) {
      reasons.push("Automatic meetings are not available for past events.");
    }

    // Automatic meetings are only valid for event types that can expose a join URL.
    const isVirtualOrHybrid = this.kind === "virtual" || this.kind === "hybrid";
    if (!isVirtualOrHybrid) {
      reasons.push("Event must be virtual or hybrid.");
    }

    // Provider meetings need a bounded schedule before they can be requested.
    if (!this.startsAt || !this.endsAt) {
      reasons.push("Set start and end times.");
    } else {
      const timezone = resolveEventTimezone();
      const startDate = parseMeetingDateTime(this.startsAt, timezone);
      const endDate = parseMeetingDateTime(this.endsAt, timezone);

      if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
        reasons.push("Provide valid start and end times.");
      } else {
        const durationMinutes = (endDate - startDate) / 60000;
        if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
          reasons.push("End time must be after start time.");
        } else if (durationMinutes < MIN_MEETING_MINUTES || durationMinutes > MAX_MEETING_MINUTES) {
          reasons.push(`Duration must be ${MIN_MEETING_MINUTES}-${MAX_MEETING_MINUTES} minutes.`);
        }
      }
    }

    // New meetings must fit the provider capacity limit before creation.
    if (!this.meetingInSync) {
      const capacityValue = this._getCapacityValue();
      if (!Number.isFinite(capacityValue) || capacityValue <= 0) {
        reasons.push(
          this._isSession() ? "Set event capacity." : "Add seats to at least one ticket type in Tickets.",
        );
      } else {
        const capacityLimit = this._getCapacityLimit();
        if (Number.isFinite(capacityLimit) && capacityValue > capacityLimit) {
          reasons.push(
            this._isSession()
              ? `Capacity exceeds meeting limit (${capacityLimit}).`
              : `Total ticket seats (${capacityValue}) exceed the meeting limit (${capacityLimit}). Reduce ticket seats in Tickets.`,
          );
        }
      }
    }

    return { allowed: reasons.length === 0, reasons };
  }

  /**
   * Validates automatic meeting request if enabled.
   * @param {Function} displaySection - Optional callback to switch to date-venue section
   * @param {object} [scheduleInputs] - Optional schedule inputs focused when invalid
   * @param {HTMLElement} [scheduleInputs.endsAtInput] - End input element
   * @param {HTMLElement} [scheduleInputs.startsAtInput] - Start input element
   * @returns {boolean} True if valid or not in automatic mode, false otherwise
   */
  validate(displaySection = null, { endsAtInput, startsAtInput } = {}) {
    if (!this._isAutomaticMeetingActive()) {
      return true;
    }

    return validateMeetingRequest({
      requested: true,
      kindValue: this.kind,
      startsAtValue: this.startsAt,
      endsAtValue: this.endsAt,
      capacityValue: this._getCapacityValue(),
      capacityLimit: this._getCapacityLimit(),
      capacityFromTicketTypes: !this._isSession(),
      showError: showErrorAlert,
      displaySection,
      startsAtInput,
      endsAtInput,
      timezone: resolveEventTimezone(),
      // Synced session meetings keep working without the capacity rules for new meetings
      validateCapacity: !(this._isSession() && this.meetingInSync),
    });
  }

  /**
   * Returns meeting fields in the same shape used by session/event payloads.
   * @returns {object} Meeting field values.
   */
  getMeetingData() {
    const isAutomatic = this._mode === "automatic" && this._createMeeting;
    const data = {
      meeting_join_url: isAutomatic ? "" : (this._joinUrl || "").trim(),
      meeting_recording_published: this._recordingPublished === true,
      meeting_recording_requested: this._recordingRequested !== false,
      meeting_recording_url: (this._recordingUrl || "").trim(),
      meeting_requested: isAutomatic,
      meeting_provider_id: isAutomatic ? (this._providerId || DEFAULT_MEETING_PROVIDER).trim() : "",
    };

    if (this._supportsJoinInstructions()) {
      data.meeting_join_instructions = isAutomatic ? "" : (this._joinInstructions || "").trim();
    }

    return data;
  }

  /**
   * Resets component to initial manual mode state.
   */
  reset() {
    this._mode = "manual";
    this._joinInstructions = "";
    this._joinUrl = "";
    this._recordingUrl = "";
    this._recordingPublished = false;
    this._rawRecordingUrls = [];
    this._recordingRequested = true;
    this._createMeeting = false;
    this._providerId = DEFAULT_MEETING_PROVIDER;
    this._hosts = [];
    this.requestUpdate();
  }

  /**
   * Applies manual meeting fields after resetting automatic meeting state.
   * @param {object} fields Manual meeting field values.
   * @param {string} [fields.meeting_join_instructions] Join instructions.
   * @param {string} [fields.meeting_join_url] URL to join the meeting.
   */
  setManualMeetingDetails({
    meeting_join_instructions: joinInstructions = "",
    meeting_join_url: joinUrl = "",
  }) {
    this._mode = "manual";
    this._joinInstructions = joinInstructions || "";
    this._joinUrl = joinUrl || "";
    this._createMeeting = false;
    this.meetingJoinInstructions = this._joinInstructions;
    this.meetingJoinUrl = this._joinUrl;
    this.requestUpdate();
  }

  /**
   * Renders hidden inputs for form submission.
   * @returns {import('lit').TemplateResult} Hidden input elements
   */
  _renderHiddenInputs() {
    const {
      meeting_join_instructions: joinInstructionsValue,
      meeting_join_url: joinUrlValue,
      meeting_recording_published: recordingPublishedValue,
      meeting_recording_requested: recordingRequestedValue,
      meeting_recording_url: recordingUrlValue,
      meeting_requested: isAutomatic,
      meeting_provider_id: providerIdValue,
    } = this.getMeetingData();

    return html`
      <input type="hidden" name="${this._getFieldName("meeting_join_url")}" value="${joinUrlValue}" />
      ${
        this._supportsJoinInstructions()
          ? html`
              <input
                type="hidden"
                name="${this._getFieldName("meeting_join_instructions")}"
                value="${joinInstructionsValue}"
              />
            `
          : ""
      }
      <input
        type="hidden"
        name="${this._getFieldName("meeting_recording_published")}"
        value="${recordingPublishedValue}"
      />
      <input
        type="hidden"
        name="${this._getFieldName("meeting_recording_requested")}"
        value="${recordingRequestedValue}"
      />
      <input
        type="hidden"
        name="${this._getFieldName("meeting_recording_url")}"
        value="${recordingUrlValue}"
      />
      <input type="hidden" name="${this._getFieldName("meeting_requested")}" value="${isAutomatic}" />
      <input type="hidden" name="${this._getFieldName("meeting_provider_id")}" value="${providerIdValue}" />
    `;
  }

  _getCapacityValue() {
    const capacityField = this._capacityField || getElementById(document, "capacity");
    if (capacityField) {
      const value = parseInt(capacityField.value, 10);
      return Number.isFinite(value) ? value : null;
    }

    const ticketTypesEditor = getElementById(document, "ticket-types-ui");
    const configuredSeatTotal =
      typeof ticketTypesEditor?.getConfiguredSeatTotal === "function"
        ? ticketTypesEditor.getConfiguredSeatTotal()
        : null;

    return Number.isFinite(configuredSeatTotal) ? configuredSeatTotal : null;
  }

  _getCapacityLimit() {
    if (!this.meetingMaxParticipants || typeof this.meetingMaxParticipants !== "object") {
      return null;
    }

    const providerKey = (this._providerId || DEFAULT_MEETING_PROVIDER).toLowerCase();
    const limit = this.meetingMaxParticipants[providerKey];
    const parsedLimit = parseInt(limit, 10);

    if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
      return parsedLimit;
    }

    return null;
  }

  _checkMeetingCapacity() {
    if (!this._isAutomaticMeetingActive()) {
      this._capacityWarning = "";
      return;
    }

    const capacityValue = this._getCapacityValue();

    const capacityLimit = this._getCapacityLimit();

    if (Number.isFinite(capacityLimit) && Number.isFinite(capacityValue) && capacityValue > capacityLimit) {
      this._capacityWarning = this._isSession()
        ? `Capacity (${capacityValue}) exceeds the configured meeting participant limit (${capacityLimit}). Ensure your meeting provider supports this many participants.`
        : `Total ticket seats (${capacityValue}) exceed the configured meeting participant limit (${capacityLimit}). Reduce ticket seats in Tickets.`;
      return;
    }

    this._capacityWarning = "";
  }

  /**
   * Determines if automatic meeting features are active for validation.
   * @returns {boolean} True when in automatic mode with a requested or synced meeting.
   */
  _isAutomaticMeetingActive() {
    return this._mode === "automatic" && (this._createMeeting || this.meetingInSync);
  }

  /**
   * Requeues a failed automatic meeting sync through the configured retry endpoint.
   * @private
   */
  async _handleRetrySync() {
    if (this._retrying || this.disabled || !this.retryUrl) {
      return;
    }

    this._retrying = true;
    const controller = new AbortController();
    this._retryAbortController = controller;

    try {
      const response = await ocgFetch(this.retryUrl, {
        credentials: "same-origin",
        method: "PUT",
        signal: controller.signal,
      });

      if (!response.ok) {
        const serverMessage = (await response.text()).trim();
        throw new Error(serverMessage || "Could not retry meeting sync. Please try again.");
      }

      if (!this.isConnected) {
        return;
      }

      this.meetingError = "";
      this.meetingInSync = false;
      this.dispatchEvent(
        new CustomEvent("meeting-sync-retried", {
          bubbles: true,
          composed: true,
        }),
      );
      showSuccessAlert("Meeting sync requeued.");
    } catch (error) {
      if (error?.name === "AbortError" || !this.isConnected) {
        return;
      }
      showErrorAlert(error?.message || "Could not retry meeting sync. Please try again.");
    } finally {
      if (this._retryAbortController === controller) {
        this._retryAbortController = null;
      }
      this._retrying = false;
    }
  }

  /**
   * Renders meeting status display for update forms.
   * @returns {import('lit').TemplateResult} Status display or empty template
   */
  _renderMeetingStatus() {
    const target = this._isSession() ? "session" : "event";
    const hasMeetingError = Boolean(this.meetingError);
    const meetingJoinUrl = this._startedInAutomaticMode ? resolveUrl(this.meetingJoinUrl) : null;
    const meetingPassword = this._startedInAutomaticMode ? this.meetingPassword?.trim() || "" : "";
    const hasProviderMeeting = this._hasExistingMeeting();
    const hasStartedOrPassed = this.meetingStarted || this.eventPast;
    const isMeetingSynced =
      this.meetingInSync &&
      !hasMeetingError &&
      !this.eventUnpublished &&
      (hasProviderMeeting || !hasStartedOrPassed);
    const shouldShowPending = this._mode === "automatic" && this._createMeeting && !isMeetingSynced;
    const hasMeetingDetails = isMeetingSynced || meetingPassword || this.meetingError || meetingJoinUrl;
    const hasUncreatedMeeting =
      !hasProviderMeeting &&
      !hasMeetingError &&
      (this.eventUnpublished || hasStartedOrPassed || !isMeetingSynced);
    const missedStartWithoutMeeting = hasUncreatedMeeting && hasStartedOrPassed;
    const waitingForPublish = hasUncreatedMeeting && !hasStartedOrPassed && this.eventUnpublished;
    const showPendingMessage = hasUncreatedMeeting && !hasStartedOrPassed && !this.eventUnpublished;
    const hasTerminalError = hasMeetingError && this.meetingInSync;
    const canRetry =
      hasTerminalError &&
      Boolean(this.retryUrl) &&
      !this.disabled &&
      !hasStartedOrPassed &&
      !this.eventUnpublished &&
      this._mode === "automatic" &&
      this._createMeeting;

    if (!shouldShowPending && !hasMeetingDetails) {
      return html``;
    }

    return html`
      <div class="rounded-lg border border-stone-200 bg-surface p-4 space-y-2 mt-4">
        <div class="flex items-center gap-3">
          ${
            hasMeetingError || missedStartWithoutMeeting
              ? html`
                  <div class="svg-icon size-4 bg-red-500 icon-ban"></div>
                  <span class="text-sm font-medium text-red-700">Meeting not synced</span>
                `
              : html`
                  ${
                    isMeetingSynced
                      ? html`
                          <div class="svg-icon size-4 bg-emerald-500 icon-check"></div>
                          <span class="text-sm font-medium text-emerald-700">Meeting synced</span>
                        `
                      : html`
                          <div class="svg-icon size-4 bg-amber-500 icon-warning"></div>
                          <span class="text-sm font-medium text-amber-700">Meeting not synced yet</span>
                        `
                  }
                `
          }
        </div>
        ${
          missedStartWithoutMeeting
            ? html`
                <p class="text-sm text-stone-700">
                  Automatic meeting creation did not complete before this ${target} started and will no longer
                  run. Switch to manual mode if you still need to add a meeting link.
                </p>
              `
            : ""
        }
        ${
          waitingForPublish
            ? html`
                <p class="text-sm text-stone-700">
                  We've requested a meeting for this ${target}. It will be created once the event is
                  published.
                </p>
              `
            : ""
        }
        ${
          showPendingMessage
            ? html`
                <p class="text-sm text-stone-700">
                  We've requested a meeting for this ${target}. The meeting details (join link and password)
                  will appear here once synced, which usually takes a few minutes.
                </p>
              `
            : ""
        }
        ${
          meetingJoinUrl
            ? html`
                <div class="text-sm text-stone-700 wrap-break-word">
                  <span class="font-medium">Join link:</span>
                  <a
                    href="${meetingJoinUrl}"
                    class="text-primary-fg hover:text-primary-fg-strong wrap-break-word"
                    target="_blank"
                    rel="noopener noreferrer"
                    >${meetingJoinUrl}</a
                  >
                </div>
              `
            : ""
        }
        ${
          meetingPassword
            ? html`
                <div class="text-sm text-stone-700">
                  <span class="font-medium">Password:</span>
                  <code class="ml-2 px-2 py-0.5 bg-stone-100 rounded text-stone-800">${meetingPassword}</code>
                </div>
              `
            : ""
        }
        ${
          this.meetingError
            ? html`
                <div class="text-sm text-red-700 bg-red-50 border border-red-100 rounded p-3" role="alert">
                  <div class="flex items-start gap-2">
                    <div class="svg-icon size-4 icon-error shrink-0 mt-0.5"></div>
                    <span>${this.meetingError}</span>
                  </div>
                </div>
                ${
                  canRetry
                    ? html`
                        <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                          <p class="text-xs text-stone-600">
                            Automatic retries have stopped. Retry syncing or switch to a manual meeting link.
                          </p>
                          <button
                            type="button"
                            class="btn-primary-outline btn-mini shrink-0 whitespace-nowrap disabled:cursor-not-allowed disabled:opacity-50"
                            data-retry-meeting-sync
                            ?disabled=${this._retrying}
                            @click=${this._handleRetrySync}
                          >
                            ${this._retrying ? "Retrying..." : "Retry sync"}
                          </button>
                        </div>
                      `
                    : !this.meetingInSync && !hasStartedOrPassed && !this.eventUnpublished
                      ? html` <p class="text-xs text-stone-600">A new sync attempt is already pending.</p> `
                      : hasStartedOrPassed
                        ? html`
                            <p class="text-xs text-stone-600">
                              Automatic retries have stopped and meetings cannot be synced after the ${target}
                              has started.
                            </p>
                          `
                        : this.eventUnpublished
                          ? html`
                              <p class="text-xs text-stone-600">
                                Publish the event to sync the meeting automatically.
                              </p>
                            `
                          : ""
                }
              `
            : ""
        }
      </div>
    `;
  }

  _renderRecordingVisibilityControl() {
    return html`
      <div class="space-y-2">
        <label class="inline-flex items-center cursor-pointer">
          <input
            type="checkbox"
            class="sr-only peer"
            .checked="${this._recordingPublished}"
            @change="${this._handleRecordingPublishedChange}"
            ?disabled=${this.disabled}
          />
          <span class="toggle-track"></span>
          <span class="ms-3 text-sm font-medium text-stone-900">Publish recording publicly</span>
        </label>
        <p class="form-legend">${MEETING_RECORDING_VISIBILITY_LEGEND}</p>
      </div>
    `;
  }

  /**
   * Renders raw provider URLs, final URL, and optional visibility controls.
   * @param {string} disabledClasses - CSS classes applied to disabled fields
   * @param {string} inputWidthClass - Optional width class for input wrappers
   * @param {boolean} showVisibilityControl - Whether to render public visibility controls
   * @returns {import('lit').TemplateResult} Recording controls
   */
  _renderRecordingControls(disabledClasses, inputWidthClass = "", showVisibilityControl = true) {
    return html`
      <div class="space-y-4">
        ${
          this._rawRecordingUrls.length > 0
            ? html`
                <div class="space-y-2">
                  <label for="${this._getFieldName("meeting_recording_raw_urls")}_0" class="form-label"
                    >Original provider recordings</label
                  >
                  ${this._rawRecordingUrls.map((rawRecordingUrl, index) => {
                    const fieldId = `${this._getFieldName("meeting_recording_raw_urls")}_${index}`;
                    return html`
                      <div class="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center ${inputWidthClass}">
                        <div class="min-w-0 flex-1">
                          <input
                            type="url"
                            id="${fieldId}"
                            class="input-primary bg-stone-100 text-stone-600 cursor-not-allowed"
                            aria-label="Original provider recording ${index + 1}"
                            .value="${rawRecordingUrl}"
                            readonly
                          />
                        </div>
                        <div class="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            class="inline-flex size-8 shrink-0 items-center justify-center border border-stone-200 rounded-full cursor-pointer hover:bg-stone-100"
                            title="Copy recording URL"
                            aria-label="Copy recording URL ${index + 1}"
                            data-raw-recording-copy
                            @click="${() => this._handleRawRecordingCopy(rawRecordingUrl)}"
                          >
                            <div class="svg-icon size-4 icon-copy bg-stone-600"></div>
                          </button>
                          <button
                            type="button"
                            class="inline-flex size-8 shrink-0 items-center justify-center border border-stone-200 rounded-full cursor-pointer hover:bg-stone-100"
                            title="Open recording URL"
                            aria-label="Open recording URL ${index + 1}"
                            data-raw-recording-open
                            @click="${() => this._handleRawRecordingOpen(rawRecordingUrl)}"
                          >
                            <div class="svg-icon size-3 icon-external-link bg-stone-600"></div>
                          </button>
                        </div>
                      </div>
                    `;
                  })}
                  <p class="form-legend whitespace-pre-line">${MEETING_RECORDING_RAW_URLS_LEGEND}</p>
                </div>
              `
            : ""
        }

        <div class="space-y-2">
          <label for="${this._getFieldName("meeting_recording_url")}" class="form-label"
            >Final public recording URL (optional)</label
          >
          <div class="mt-2 ${inputWidthClass}">
            <input
              type="url"
              id="${this._getFieldName("meeting_recording_url")}"
              class="input-primary ${disabledClasses}"
              placeholder="https://youtube.com/watch?v=..."
              .value="${this._recordingUrl}"
              @input="${this._handleRecordingUrlChange}"
              ?disabled=${this.disabled}
            />
          </div>
          <p class="form-legend">${MEETING_RECORDING_URL_LEGEND}</p>
        </div>

        ${showVisibilityControl ? this._renderRecordingVisibilityControl() : ""}
      </div>
    `;
  }

  /**
   * Renders manual mode fields (meeting and recording URLs).
   * @returns {import('lit').TemplateResult} Manual mode field elements
   */
  _renderManualFields() {
    const disabledClasses = this.disabled ? "bg-stone-100 text-stone-500 cursor-not-allowed" : "";
    return html`
      <div class="space-y-2">
        <label for="${this._getFieldName("meeting_join_url")}" class="form-label">Meeting URL</label>
        <div class="mt-2">
          <input
            type="url"
            id="${this._getFieldName("meeting_join_url")}"
            class="input-primary ${disabledClasses}"
            placeholder="https://meet.example.com/123456789"
            .value="${this._joinUrl}"
            @input="${this._handleJoinUrlChange}"
            ?disabled=${this.disabled}
          />
        </div>
        <p class="form-legend">Zoom, Teams, Meet, or any other video link.</p>
      </div>

      ${
        this._supportsJoinInstructions()
          ? html`
              <div class="space-y-2">
                <label for="${this._getFieldName("meeting_join_instructions")}" class="form-label"
                  >Join instructions (optional)</label
                >
                <div class="mt-2">
                  <textarea
                    id="${this._getFieldName("meeting_join_instructions")}"
                    class="input-primary ${disabledClasses}"
                    rows="4"
                    maxlength="500"
                    placeholder="Add passcodes, waiting room details, or other attendee instructions."
                    .value="${this._joinInstructions}"
                    @input="${this._handleJoinInstructionsChange}"
                    ?disabled=${this.disabled}
                  ></textarea>
                </div>
                <p class="form-legend">Shown with the meeting details on the public event page.</p>
              </div>
            `
          : ""
      }
      ${this._renderRecordingControls(disabledClasses)}
    `;
  }

  /**
   * Renders automatic mode fields.
   * @returns {import('lit').TemplateResult} Automatic mode field elements
   */
  _renderAutomaticFields() {
    return html`
      <div class="space-y-4 rounded-xl border border-stone-200 bg-surface p-4 md:p-5 md:col-span-2">
        <div class="space-y-1">
          <div class="text-base font-semibold text-stone-900 mb-3">Create meeting automatically</div>
          <p class="form-legend">We will create and manage the meeting when you save this event.</p>
          <ul class="list-disc list-inside mt-2 form-legend">
            <li>Only available for virtual or hybrid events.</li>
            <li>
              Meeting duration must be between ${MIN_MEETING_MINUTES} and ${MAX_MEETING_MINUTES} minutes.
            </li>
            <li>Manual join links cannot be set while automatic creation is on.</li>
            <li>You can choose a raw provider recording or replace it later with a processed upload.</li>
            <li>The meeting is not going to be created until you publish the event.</li>
          </ul>
        </div>

        ${
          this._createMeeting
            ? html`
                <div class="space-y-7">
                  <div class="space-y-2 lg:w-1/2">
                    <label class="form-label text-sm font-medium text-stone-900">Meeting provider</label>
                    <select
                      class="input-primary ${
                        this.disabled ? "bg-stone-100 text-stone-500 cursor-not-allowed" : ""
                      }"
                      @change="${(event) => {
                        this._providerId = event.target.value || DEFAULT_MEETING_PROVIDER;
                        this._checkMeetingCapacity();
                      }}"
                      ?disabled=${this.disabled}
                    >
                      <option value="zoom" .selected="${this._providerId === DEFAULT_MEETING_PROVIDER}">
                        Zoom
                      </option>
                    </select>
                  </div>
                  <div class="space-y-2 lg:w-1/2">
                    <label class="form-label text-sm font-medium text-stone-900"> Meeting host emails </label>
                    <multiple-inputs
                      id="meeting-hosts-input"
                      .items="${this._hosts}"
                      field-name="${this._getFieldName("meeting_hosts")}"
                      input-type="email"
                      label="Host"
                      placeholder="host@example.com"
                      legend="${this._getMeetingHostsLegend()}"
                      ?disabled=${this.disabled}
                    >
                    </multiple-inputs>
                  </div>
                  ${
                    !this._isSession()
                      ? html`
                          <div class="space-y-4">
                            <div class="space-y-2">
                              <label class="inline-flex items-center cursor-pointer">
                                <input
                                  type="checkbox"
                                  class="sr-only peer"
                                  .checked="${this._recordingRequested}"
                                  @change="${this._handleRecordingRequestedChange}"
                                  ?disabled=${this.disabled}
                                />
                                <span class="toggle-track"></span>
                                <span class="ms-3 text-sm font-medium text-stone-900">Record meeting</span>
                              </label>
                              <p class="form-legend">Enable automatic recording for this meeting.</p>
                            </div>
                            ${this._renderRecordingVisibilityControl()}
                          </div>
                        `
                      : ""
                  }
                </div>
              `
            : ""
        }
        ${this._renderRecordingControls(
          this.disabled ? "bg-stone-100 text-stone-500 cursor-not-allowed" : "",
          "lg:w-1/2",
          this._isSession() || !this._createMeeting,
        )}
      </div>
    `;
  }

  /**
   * Renders the main component template.
   * @returns {import('lit').TemplateResult} Component template
   */
  render() {
    const availability = this._getAutomaticAvailability();
    const automaticSelected = this._mode === "automatic";
    const syncedPastAutomatic = this.eventPast && automaticSelected && this.meetingInSync;
    const automaticReasons = syncedPastAutomatic ? [] : availability.reasons;
    const automaticReasonsIntro = this.eventPast
      ? "This option is unavailable:"
      : "Complete these requirements to enable this option:";
    const modeOptions = [
      {
        value: "manual",
        title: "Use my own meeting link",
        description: "Paste a Zoom, Teams, Meet, or other link.",
        helper: "",
        disabled: this.disabled,
      },
      {
        value: "automatic",
        title: "Create meeting automatically",
        description: "We will create and manage a meeting when you save this event.",
        note: syncedPastAutomatic
          ? "This existing automatic meeting is preserved. New automatic meetings cannot be enabled for past events."
          : "",
        reasons: automaticReasons,
        reasonsIntro: automaticReasonsIntro,
        requirementsHelper: this._isSession()
          ? ""
          : "Automatic meeting capacity is based on total seats across all ticket types.",
        disabled: this.disabled || !availability.allowed,
      },
    ];

    return html`
      ${this._renderHiddenInputs()}

      <div class="space-y-8 max-w-5xl">
        <div class="grid grid-cols-1 gap-6 lg:grid-cols-2">
          ${modeOptions.map((option) => this._renderModeOption(option))}
        </div>

        <div class="grid grid-cols-1 gap-6 ${this._mode === "manual" ? "" : "md:grid-cols-2"}">
          ${this._mode === "manual" ? this._renderManualFields() : this._renderAutomaticFields()}
        </div>

        ${
          this._capacityWarning
            ? html`
                <div class="rounded-lg border border-amber-200 bg-amber-50 text-amber-800 text-sm p-3">
                  ${this._capacityWarning}
                </div>
              `
            : ""
        }
        ${this._mode === "automatic" ? this._renderMeetingStatus() : ""}
      </div>
    `;
  }
}

customElements.define("online-event-details", OnlineEventDetails);
