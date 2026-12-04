import { showErrorAlert } from "/static/js/common/alerts.js";
import { getElementById } from "/static/js/common/dom.js";
import {
  clearCfsWindowValidity,
  clearSessionDateBoundsValidity,
  getBlankRequiredFieldError,
  parseLocalDate,
  validateCfsWindow,
  validateEventDates,
  validateRegistrationWindow,
  validateSessionDateBounds,
} from "/static/js/common/form-validation.js";
import { getEventPageFormIds } from "/static/js/dashboard/group/event-page/context.js";

// Tracks cleanup callbacks for controls flagged by the whitespace check so prior errors
// are always reset on the next validation pass (including editor-backed textareas).
const whitespaceValidityCleanups = new WeakMap();

/**
 * Clears any prior whitespace custom validity and removes its paired listeners.
 * @param {HTMLElement} control - Form control to reset.
 * @returns {void}
 */
const clearWhitespaceValidity = (control) => {
  whitespaceValidityCleanups.get(control)?.();
};

/**
 * Marks a required control with a whitespace error and wires paired listeners that
 * clear both handlers when the user edits the field.
 * @param {HTMLElement} control - Invalid whitespace-only form control.
 * @param {string} error - Validation error message.
 * @returns {void}
 */
const applyWhitespaceValidity = (control, error) => {
  clearWhitespaceValidity(control);
  control.setCustomValidity(error);
  const cleanup = () => {
    control.setCustomValidity("");
    control.removeEventListener("input", cleanup);
    control.removeEventListener("change", cleanup);
    whitespaceValidityCleanups.delete(control);
  };
  whitespaceValidityCleanups.set(control, cleanup);
  control.addEventListener("input", cleanup);
  control.addEventListener("change", cleanup);
};

/**
 * Finds the first invalid form control, re-evaluating any prior whitespace errors so
 * editor-backed or newly disabled fields never stay stuck invalid.
 * @param {HTMLFormElement} formElement - Form to inspect.
 * @returns {{ control: HTMLElement, whitespaceError: string|null }|null} Invalid control descriptor, or null when valid.
 */
const findFirstInvalidFormControl = (formElement) => {
  const controls = Array.from(formElement.elements || []);

  for (const control of controls) {
    if (!(control instanceof HTMLElement) || typeof control.checkValidity !== "function") {
      continue;
    }

    clearWhitespaceValidity(control);

    if ("willValidate" in control && !control.willValidate) {
      continue;
    }

    if ("validity" in control && control.validity) {
      if (!control.validity.valid) {
        return { control, whitespaceError: null };
      }
    } else if (!control.checkValidity()) {
      return { control, whitespaceError: null };
    }

    // Mirror form-validation.js's whitespace check so hidden tabs are activated
    // and reported visibly before htmx:configRequest cancels silently on them.
    if (control.dataset.managedValidity === undefined) {
      const whitespaceError = getBlankRequiredFieldError(control);
      if (whitespaceError) {
        return { control, whitespaceError };
      }
    }
  }

  return null;
};

/**
 * Reports native validity on a field after its section has been made visible.
 * @param {HTMLElement|HTMLFormElement} target Element that owns the validity UI.
 * @returns {void}
 */
const reportInvalidTarget = (target) => {
  const report = () => {
    if (target instanceof HTMLElement && typeof target.scrollIntoView === "function") {
      target.scrollIntoView({ behavior: "auto", block: "center" });
    }

    if (target instanceof HTMLElement && typeof target.focus === "function") {
      target.focus({ preventScroll: true });
    }

    target.reportValidity();
  };

  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => setTimeout(report, 0));
  } else {
    setTimeout(report, 0);
  }
};

/**
 * Validates the common event forms and activates the first invalid section.
 * @param {Object} config Validation configuration.
 * @param {Document|Element} config.pageRoot Page root.
 * @param {string[]} config.formSections Form ids to validate.
 * @param {(sectionName: string) => void} config.displayActiveSection
 * Section activation callback.
 * @param {HTMLInputElement|null} config.cfsStartsAtInput CFS starts input.
 * @param {HTMLInputElement|null} config.cfsEndsAtInput CFS ends input.
 * @returns {boolean} True when every existing form is valid.
 */
const validateEventFormsAcrossSections = ({
  pageRoot,
  formSections,
  displayActiveSection,
  cfsStartsAtInput,
  cfsEndsAtInput,
}) => {
  clearCfsWindowValidity({
    cfsStartsInput: cfsStartsAtInput,
    cfsEndsInput: cfsEndsAtInput,
  });
  clearSessionDateBoundsValidity({
    sessionForm: getElementById(pageRoot, "sessions-form"),
  });

  for (const formId of formSections) {
    const formElement = getElementById(pageRoot, formId);

    if (formElement) {
      const invalidMatch = findFirstInvalidFormControl(formElement);
      if (invalidMatch?.whitespaceError) {
        applyWhitespaceValidity(invalidMatch.control, invalidMatch.whitespaceError);
      }
      const invalidTarget = invalidMatch?.control || (!formElement.checkValidity() ? formElement : null);

      if (!invalidTarget) {
        continue;
      }

      displayActiveSection(formId.replace(/-form$/, ""));
      reportInvalidTarget(invalidTarget);
      return false;
    }
  }

  return true;
};

/**
 * Validates session online-event-details widgets inside sessions-section.
 * @param {Object} config Validation configuration.
 * @param {(selector: string) => Element|null} config.queryOne Root-scoped query helper.
 * @param {(sectionName: string) => void} config.displayActiveSection
 * Section activation callback.
 * @returns {boolean} True when every session online details widget is valid.
 */
const validateSessionOnlineDetailsWidgets = ({ queryOne, displayActiveSection }) => {
  const sessionsSection = queryOne("sessions-section");
  if (!sessionsSection) {
    return true;
  }

  const sessionOnlineDetails = sessionsSection.querySelectorAll("online-event-details");
  const displaySessionsSection = () => displayActiveSection("sessions");

  for (const component of sessionOnlineDetails) {
    if (!component.validate(displaySessionsSection)) {
      displaySessionsSection();
      return false;
    }
  }

  return true;
};

/**
 * Builds the shared validation callbacks used by event page bootstraps.
 * @param {Object} config Validation helper configuration.
 * @param {Document|Element} config.pageRoot Page root.
 * @param {(selector: string) => Element|null} config.queryOne
 * Root-scoped selector lookup.
 * @param {(sectionName: string) => void} config.displayActiveSection
 * Section activation callback.
 * @param {HTMLInputElement|null} config.cfsStartsAtInput CFS starts input.
 * @param {HTMLInputElement|null} config.cfsEndsAtInput CFS ends input.
 * @param {() => void} config.syncEventEnrollmentState Enrollment state callback.
 * @returns {Object} Shared validation callbacks.
 */
export const createEventPageValidationCallbacks = ({
  pageRoot,
  queryOne,
  displayActiveSection,
  cfsStartsAtInput,
  cfsEndsAtInput,
  syncEventEnrollmentState,
}) => ({
  validateEventForms: () => {
    syncEventEnrollmentState();
    return validateEventFormsAcrossSections({
      pageRoot,
      formSections: getEventPageFormIds(pageRoot),
      displayActiveSection,
      cfsStartsAtInput,
      cfsEndsAtInput,
    });
  },
  validateSessionOnlineDetails: () =>
    validateSessionOnlineDetailsWidgets({
      queryOne,
      displayActiveSection,
    }),
  showSessionBoundsError: () => {
    showErrorAlert(
      getSessionBoundsErrorMessage({
        pageRoot,
      }),
    );
  },
});

/**
 * Resolves the most specific session bounds validation error.
 * @param {Object} config Error lookup configuration.
 * @param {Document|Element} config.pageRoot Page root.
 * @returns {string} Validation message.
 */
const getSessionBoundsErrorMessage = ({ pageRoot }) => {
  const sessionsForm = getElementById(pageRoot, "sessions-form");
  const sessionDateInputs = sessionsForm?.querySelectorAll(
    'input[name^="sessions"][name$="[starts_at]"], input[name^="sessions"][name$="[ends_at]"]',
  );
  const invalidInput = sessionDateInputs
    ? Array.from(sessionDateInputs).find((input) => !!input.validationMessage)
    : null;

  return invalidInput?.validationMessage || "Session dates must be within the event start and end dates.";
};

/**
 * Attaches the shared HTMX before-request validation flow for event save buttons.
 * @param {Object} config Save validation configuration.
 * @param {HTMLElement|null} config.saveButton Save button element.
 * @param {string} config.saveButtonId Expected save button id.
 * @param {() => boolean} config.validateEventForms Cross-form validation callback.
 * @param {() => boolean} config.validateSessionOnlineDetails
 * Session online details validation callback.
 * @param {() => void} config.showSessionBoundsError Session bounds error callback.
 * @param {(sectionName: string) => void} config.displayActiveSection
 * Section activation callback.
 * @param {Document|Element} config.pageRoot Page root.
 * @param {HTMLInputElement|null} config.startsAtInput Event start input.
 * @param {HTMLInputElement|null} config.endsAtInput Event end input.
 * @param {HTMLInputElement|null} config.registrationStartsAtInput
 * Registration start input.
 * @param {HTMLInputElement|null} config.registrationEndsAtInput Registration end input.
 * @param {HTMLInputElement|null} config.cfsEnabledInput Hidden CFS enabled input.
 * @param {HTMLInputElement|null} config.cfsStartsAtInput CFS starts input.
 * @param {HTMLInputElement|null} config.cfsEndsAtInput CFS ends input.
 * @param {HTMLElement|null} config.onlineEventDetails Online details component.
 * @param {boolean} config.allowPastDates Whether past dates are allowed.
 * @param {Date|null} [config.latestDate=null] Latest allowed date override.
 * @returns {void}
 */
export const attachEventSaveBeforeRequestValidation = ({
  saveButton,
  saveButtonId,
  validateEventForms,
  validateSessionOnlineDetails,
  showSessionBoundsError,
  displayActiveSection,
  pageRoot,
  startsAtInput,
  endsAtInput,
  registrationStartsAtInput,
  registrationEndsAtInput,
  cfsEnabledInput,
  cfsStartsAtInput,
  cfsEndsAtInput,
  onlineEventDetails,
  allowPastDates,
  latestDate = null,
}) => {
  if (!saveButton) {
    return;
  }

  saveButton.addEventListener("htmx:beforeRequest", (event) => {
    if (event.detail.elt.id !== saveButtonId) {
      return;
    }

    const isValid = validateEventForms();
    const eventStartsAt = parseLocalDate(startsAtInput?.value);
    const eventEndsAt = parseLocalDate(endsAtInput?.value);
    const datesValid = validateEventDates({
      startsInput: startsAtInput,
      endsInput: endsAtInput,
      allowPastDates,
      latestDate,
      onDateSection: () => displayActiveSection("date-venue"),
    });
    const registrationWindowValid = validateRegistrationWindow({
      registrationStartsInput: registrationStartsAtInput,
      registrationEndsInput: registrationEndsAtInput,
      eventStartsInput: startsAtInput,
      onDateSection: () => displayActiveSection("date-venue"),
    });
    const cfsValid = validateCfsWindow({
      cfsEnabledInput,
      cfsStartsInput: cfsStartsAtInput,
      cfsEndsInput: cfsEndsAtInput,
      eventStartsInput: startsAtInput,
      onDateSection: () => displayActiveSection("date-venue"),
      onCfsSection: () => displayActiveSection("cfs"),
    });

    if (!datesValid || !registrationWindowValid || !cfsValid) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return false;
    }

    let onlineValid = true;
    if (onlineEventDetails) {
      onlineEventDetails.startsAt = startsAtInput?.value || "";
      onlineEventDetails.endsAt = endsAtInput?.value || "";
      onlineValid = onlineEventDetails.validate(displayActiveSection, { endsAtInput, startsAtInput });
    }

    const sessionsOnlineValid = validateSessionOnlineDetails();
    const sessionBoundsValid = datesValid
      ? validateSessionDateBounds({
          eventStartsAt,
          eventEndsAt,
          sessionForm: getElementById(pageRoot, "sessions-form"),
          onSessionsSection: () => displayActiveSection("sessions"),
        })
      : true;

    if (!sessionBoundsValid) {
      showSessionBoundsError();
    }

    if (
      !isValid ||
      !datesValid ||
      !registrationWindowValid ||
      !cfsValid ||
      !onlineValid ||
      !sessionsOnlineValid ||
      !sessionBoundsValid
    ) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return false;
    }
  });
};
