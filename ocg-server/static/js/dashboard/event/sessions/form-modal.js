import { html } from "lit";
import { getElementById } from "/static/js/common/dom.js";
import { LitWrapper } from "/static/js/common/lit-wrapper.js";
import {
  bindModalDismissListeners,
  closeModalBodyScroll,
  openModalBodyScroll,
} from "/static/js/common/modals/modal-lifecycle.js";
import { isEscapeEvent } from "/static/js/common/keyboard.js";
import "/static/js/dashboard/event/sessions/item.js";
import { createEmptySession } from "/static/js/dashboard/event/sessions/schedule.js";

const MODAL_FOCUS_SELECTOR =
  "[autofocus], button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), " +
  'textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modal for adding/editing sessions.
 * @extends LitWrapper
 */
class SessionFormModal extends LitWrapper {
  /**
   * Component properties definition.
   * @property {Array} sessionKinds - Available session kinds.
   * @property {Array} approvedSubmissions - Approved CFS submissions.
   * @property {Array} labels - Named event labels available for sessions.
   * @property {number} labelMaxSelected - Max labels assigned to one session.
   * @property {Array} usedSubmissionIds - Submission ids used by other sessions.
   * @property {Object} meetingMaxParticipants - Limits per meeting provider.
   * @property {boolean} meetingsEnabled - Whether meetings can be configured.
   * @property {number} descriptionMaxLength - Max session description length.
   * @property {number} sessionNameMaxLength - Max session title length.
   * @property {number} locationMaxLength - Max session location length.
   * @property {boolean} disabled - Whether editing controls are disabled.
   * @property {string} eventId - Parent event identifier when editing an existing event.
   * @property {boolean} eventPast - Whether the parent event is in the past.
   * @property {boolean} eventUnpublished - Whether the parent event is unpublished.
   * @property {boolean} _isOpen - Whether the modal is visible.
   * @property {?Object} _session - Session being edited.
   * @property {string} _prefilledDate - Date used to pre-fill time fields.
   * @property {boolean} _isNewSession - Whether current session is new.
   */
  static properties = {
    sessionKinds: { type: Array },
    approvedSubmissions: { type: Array },
    labels: { type: Array },
    labelMaxSelected: { type: Number },
    usedSubmissionIds: { type: Array },
    meetingMaxParticipants: { type: Object },
    meetingsEnabled: { type: Boolean },
    descriptionMaxLength: { type: Number },
    sessionNameMaxLength: { type: Number },
    locationMaxLength: { type: Number },
    disabled: { type: Boolean },
    eventId: { type: String },
    eventPast: { type: Boolean },
    eventUnpublished: { type: Boolean },
    _isOpen: { type: Boolean },
    _session: { type: Object },
    _prefilledDate: { type: String },
    _isNewSession: { type: Boolean },
  };

  constructor() {
    super();
    this.sessionKinds = [];
    this.approvedSubmissions = [];
    this.labels = [];
    this.labelMaxSelected = 0;
    this.usedSubmissionIds = [];
    this.meetingMaxParticipants = {};
    this.meetingsEnabled = false;
    this.descriptionMaxLength = undefined;
    this.sessionNameMaxLength = undefined;
    this.locationMaxLength = undefined;
    this.disabled = false;
    this.eventId = "";
    this.eventPast = false;
    this.eventUnpublished = false;
    this._isOpen = false;
    this._session = null;
    this._prefilledDate = "";
    this._isNewSession = false;
    this._handleKeydown = this._handleKeydown.bind(this);
    this._handleMeetingSyncRetried = this._handleMeetingSyncRetried.bind(this);
    this._onDataChange = this._onDataChange.bind(this);
    this._removeDismissListeners = null;
    this._focusOrigin = null;
  }

  connectedCallback() {
    super.connectedCallback();
    this._removeDismissListeners = bindModalDismissListeners({ onKeydown: this._handleKeydown });
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._isOpen = closeModalBodyScroll(this._isOpen);
    this._removeDismissListeners?.();
    this._removeDismissListeners = null;
  }

  /**
   * Opens the modal for adding or editing a session.
   * @param {Object|null} session - Session to edit, or null for new session
   * @param {string} prefilledDate - Date to pre-fill for the session
   */
  open(session = null, prefilledDate = "") {
    const activeElement = document.activeElement;
    this._focusOrigin = activeElement instanceof HTMLElement ? activeElement : null;
    this._isNewSession = !session;
    this._session = session ? { ...session } : createEmptySession(Date.now());
    this._prefilledDate = prefilledDate;
    this._isOpen = openModalBodyScroll(this._isOpen);
    this.updateComplete.then(() => this._focusOpenModal());
  }

  /**
   * Closes the modal.
   */
  close() {
    if (!this._isOpen) return;
    const wasOpen = this._isOpen;
    this._isOpen = false;
    this._session = null;
    this._prefilledDate = "";
    this._isOpen = closeModalBodyScroll(wasOpen);
    this._restoreFocus();
  }

  /**
   * Moves focus to the first useful modal control after render.
   * @private
   */
  _focusOpenModal() {
    if (!this._isOpen) return;
    const dialog = this.querySelector('[role="dialog"]');
    const focusTarget =
      dialog?.querySelector("session-item input:not([disabled]), session-item select:not([disabled])") ||
      dialog?.querySelector(MODAL_FOCUS_SELECTOR);
    if (focusTarget instanceof HTMLElement) {
      focusTarget.focus();
      return;
    }
    if (dialog instanceof HTMLElement) {
      dialog.focus();
    }
  }

  /**
   * Restores focus to the control that opened the modal.
   * @private
   */
  _restoreFocus() {
    if (this._focusOrigin instanceof HTMLElement && document.contains(this._focusOrigin)) {
      this._focusOrigin.focus();
    }
    this._focusOrigin = null;
  }

  /**
   * Handles Escape key to close modal unless a nested control already handled it.
   * @param {KeyboardEvent} event
   * @private
   */
  _handleKeydown(event) {
    if (!event.defaultPrevented && isEscapeEvent(event) && this._isOpen) {
      this.close();
    }
  }

  /**
   * Mirrors a successful session meeting sync retry onto the modal session and parent section.
   * @private
   */
  _handleMeetingSyncRetried() {
    if (!this._session) return;
    this._session = {
      ...this._session,
      meeting_error: "",
      meeting_in_sync: false,
    };
    if (this._session.session_id) {
      this.dispatchEvent(
        new CustomEvent("session-meeting-sync-retried", {
          bubbles: true,
          composed: true,
          detail: { sessionId: this._session.session_id },
        }),
      );
    }
  }

  /**
   * Handles session data changes from SessionItem.
   * @param {Object} data - Updated session data
   * @private
   */
  _onDataChange(data) {
    this._session = data;
  }

  /**
   * Validates the session meeting settings, saves the session and closes the modal.
   * @private
   */
  _onSave() {
    const sessionItem = this.querySelector("session-item");
    const invalidField = sessionItem
      ? Array.from(sessionItem.querySelectorAll("input, select, textarea")).find(
          (field) => typeof field.checkValidity === "function" && !field.checkValidity(),
        )
      : null;

    if (invalidField && typeof invalidField.reportValidity === "function") {
      invalidField.reportValidity();
      return;
    }

    if (!this._session?.name || !this._session?.starts_at) {
      return;
    }

    const onlineEventDetails = sessionItem?.querySelector("online-event-details");

    // Keep the modal open while the automatic meeting settings are invalid.
    if (
      typeof onlineEventDetails?.validate === "function" &&
      !onlineEventDetails.validate(null, {
        endsAtInput: getElementById(sessionItem, `session-${sessionItem.index}-ends-at`),
        startsAtInput: getElementById(sessionItem, `session-${sessionItem.index}-starts-at`),
      })
    ) {
      return;
    }

    if (typeof onlineEventDetails?.getMeetingData === "function") {
      const meetingData = onlineEventDetails.getMeetingData();
      // Keep an existing provider join URL in editing state while automatic mode stays enabled
      // (hidden-inputs.js strips it from the outgoing payload) so reopening the session still
      // recognizes the created meeting and warns before switching to manual.
      const preserveProviderJoinUrl =
        meetingData.meeting_requested &&
        (this._session.meeting_requested || this._session.meeting_in_sync) &&
        Boolean(this._session.meeting_join_url);
      this._session = {
        ...this._session,
        ...meetingData,
        ...(preserveProviderJoinUrl ? { meeting_join_url: this._session.meeting_join_url } : {}),
      };
    }

    this.dispatchEvent(
      new CustomEvent("session-saved", {
        detail: {
          session: this._session,
          isNew: this._isNewSession,
        },
        bubbles: true,
        composed: true,
      }),
    );
    this.close();
  }

  render() {
    if (!this._isOpen || !this._session) {
      return html``;
    }

    const modalTitle = this._isNewSession ? "Add session" : "Edit session";
    const currentUsedIds = this._isNewSession
      ? this.usedSubmissionIds
      : this.usedSubmissionIds.filter((id) => id !== this._session.cfs_submission_id);

    return html`
      <div
        class="fixed inset-0 flex items-center justify-center overflow-y-auto overflow-x-hidden z-[1000]"
        role="dialog"
        aria-modal="true"
        aria-labelledby="session-form-modal-title"
        tabindex="-1"
        data-pending-changes-ignore
      >
        <div class="absolute inset-0 bg-stone-950 opacity-35" @click=${() => this.close()}></div>
        <div class="modal-panel p-4 max-w-6xl">
          <div class="modal-card rounded-2xl">
            <div class="flex items-center justify-between p-5 border-b border-stone-200 shrink-0">
              <h3 id="session-form-modal-title" class="text-xl font-semibold text-stone-900">
                ${modalTitle}
              </h3>
              <button
                type="button"
                class="group text-stone-400 bg-transparent hover:bg-stone-100 transition-colors rounded-lg text-sm w-8 h-8 inline-flex justify-center items-center"
                @click=${() => this.close()}
              >
                <div
                  class="svg-icon w-4 h-4 bg-stone-400 group-hover:bg-stone-600 transition-colors icon-close"
                ></div>
                <span class="sr-only">Close modal</span>
              </button>
            </div>

            <div class="modal-body p-6 flex-1">
              <session-item
                .data=${this._session}
                .index=${0}
                .sessionKinds=${this.sessionKinds}
                .approvedSubmissions=${this.approvedSubmissions}
                .labels=${this.labels}
                .labelMaxSelected=${this.labelMaxSelected}
                .usedSubmissionIds=${currentUsedIds}
                .meetingMaxParticipants=${this.meetingMaxParticipants}
                .meetingsEnabled=${this.meetingsEnabled}
                .descriptionMaxLength=${this.descriptionMaxLength}
                .sessionNameMaxLength=${this.sessionNameMaxLength}
                .locationMaxLength=${this.locationMaxLength}
                .onDataChange=${this._onDataChange}
                .disabled=${this.disabled}
                .eventId=${this.eventId}
                .eventPast=${this.eventPast}
                .eventUnpublished=${this.eventUnpublished}
                .prefilledDate=${this._prefilledDate}
                @meeting-sync-retried=${this._handleMeetingSyncRetried}
              ></session-item>
            </div>

            <div class="flex items-center justify-end gap-3 p-5 border-t border-stone-200 shrink-0">
              <button type="button" class="btn-secondary" @click=${() => this.close()}>Cancel</button>
              <button type="button" class="btn-primary" @click=${() => this._onSave()}>
                ${this._isNewSession ? "Add session" : "Save changes"}
              </button>
            </div>
          </div>
        </div>
      </div>
    `;
  }
}

customElements.define("session-form-modal", SessionFormModal);
