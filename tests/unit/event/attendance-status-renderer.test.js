import { expect } from "@open-wc/testing";

import { PHONE_MEDIA_QUERY } from "/static/js/common/phone-viewport.js";
import { getAttendanceMeta } from "/static/js/event/attendance-dom.js";
import { renderMeetingDetails } from "/static/js/event/attendance-view.js";
import {
  renderAttendanceCheckResponse,
  storePendingAttendanceCheckResponse,
} from "/static/js/event/attendance/status-renderer.js";
import { resetDom } from "/tests/unit/test-utils/dom.js";
import { stubMatchMedia } from "/tests/unit/test-utils/media.js";

const CHECK_FAILED_MESSAGE = "Couldn't load your registration.";
const PAST_TITLE = "You cannot change attendance because the event has ended.";
const PENDING_APPROVAL_REASON = "Awaiting organizer approval.";
const REFUND_PENDING_BAR_REASON = "Awaiting organizer review.";
const REFUND_PENDING_TITLE = "Your refund request is waiting for organizer review.";
const SOLD_OUT_TITLE = "This event is sold out.";

/** Builds an attendance container with the controls the bar reads. */
const renderContainer = ({ dataset = {}, phoneBar = false } = {}) => {
  document.body.innerHTML = `
    <div
      data-attendance-container
      data-availability-hydrated="true"
      data-has-visible-ticket-types="true"
      data-is-simple-rsvp="true"
      data-ticket-purchase-available="true"
      ${phoneBar ? 'data-phone-bar="hidden"' : ""}
    >
      <div data-attendance-role="bar-summary">
        <p data-attendance-role="bar-reason"></p>
      </div>
      <button data-attendance-role="loading-btn" disabled></button>
      <button data-attendance-role="signin-btn" class="hidden">
        <div data-attendance-icon></div><span data-attendance-label></span>
      </button>
      <p data-attendance-role="check-status" role="status"></p>
      <button data-attendance-role="retry-btn" type="button" class="hidden">
        <div data-attendance-icon></div><span data-attendance-label>Retry</span>
      </button>
      <button data-attendance-role="attend-btn" class="hidden">
        <div data-attendance-icon></div><span data-attendance-label></span>
      </button>
      <a data-join-link class="hidden" href="https://example.test/meeting"></a>
      <button data-attendance-role="leave-btn" class="hidden">
        <div data-attendance-icon></div><span data-attendance-label></span>
      </button>
      <details data-attendance-role="actions-menu">
        <button data-attendance-role="checkout-cancel-btn" class="hidden">
          <div data-attendance-icon></div><span data-attendance-label></span>
        </button>
      </details>
      <button data-attendance-role="refund-btn" class="hidden">
        <div data-attendance-icon></div><span data-attendance-label></span>
      </button>
    </div>
  `;

  const container = document.querySelector("[data-attendance-container]");
  Object.assign(container.dataset, dataset);
  return container;
};

/** Returns the afterRequest event of a successful enrollment response. */
const enrollmentEvent = (response) => ({
  detail: { xhr: { responseText: JSON.stringify(response), status: 200 } },
});

const signedOutEvent = { detail: { xhr: { responseText: "", status: 401 } } };

const failedCheckEvent = { detail: { xhr: { responseText: "", status: 0 } } };

const getReason = (container) => container.querySelector('[data-attendance-role="bar-reason"]').textContent;

describe("attendance status renderer", () => {
  let media;

  afterEach(() => {
    media?.restore();
    resetDom();
  });

  describe("on phones", () => {
    beforeEach(() => {
      media = stubMatchMedia({ [PHONE_MEDIA_QUERY]: true });
    });

    it("leaves the bar alone while the visible control is enabled", () => {
      // Render a guest on an open event.
      const container = renderContainer();
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));

      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
      expect(getReason(container)).to.equal("");
      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
    });

    it("writes no reason for a disabled control without a title", () => {
      // A member's expired ticket offer keeps a disabled button whose label already explains it.
      const container = renderContainer();
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "offer-expired" }));

      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
      expect(getReason(container)).to.equal("");
    });

    it("writes the disabled control's title as the reason", () => {
      // Render a guest on a sold-out event without a waiting list.
      const container = renderContainer({ dataset: { capacity: "10", remainingCapacity: "0" } });
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));

      expect(container.hasAttribute("data-bar-reason")).to.equal(true);
      expect(getReason(container)).to.equal(SOLD_OUT_TITLE);
    });

    it("clears the reason once the control is enabled again", () => {
      // Render a full event, then a spot opening up.
      const container = renderContainer({ dataset: { capacity: "10", remainingCapacity: "0" } });
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));
      container.dataset.remainingCapacity = "2";
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));

      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
      expect(getReason(container)).to.equal("");
    });

    it("shows the pending-approval reason beside the enabled request control", () => {
      // An invitation request awaiting review keeps an enabled Cancel control.
      const container = renderContainer();
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "pending-approval" }));

      const control = container.querySelector('[data-attendance-role="leave-btn"]');
      expect(control.disabled).to.equal(false);
      expect(container.hasAttribute("data-bar-reason")).to.equal(true);
      expect(getReason(container)).to.equal(PENDING_APPROVAL_REASON);
    });

    it("clears the pending-approval reason once the request becomes attendance", () => {
      // The request is approved, so the reused control now cancels attendance with no reason.
      const container = renderContainer();
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "pending-approval" }));
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "attendee" }));

      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
      expect(getReason(container)).to.equal("");
    });

    it("keeps the bar hidden on a past event with no action", () => {
      // An attendee on a past event has only a disabled Cancel attendance.
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "attendee" }));

      expect(container.dataset.phoneBar).to.equal("hidden");
    });

    it("writes the load error as the reason beside Retry", () => {
      // The registration check fails with a network error.
      const container = renderContainer();
      renderAttendanceCheckResponse(container, failedCheckEvent);

      const retryButton = container.querySelector('[data-attendance-role="retry-btn"]');
      expect(retryButton.classList.contains("hidden")).to.equal(false);
      expect(container.hasAttribute("data-bar-reason")).to.equal(true);
      expect(getReason(container)).to.equal(CHECK_FAILED_MESSAGE);
    });

    it("keeps the bar visible with Retry on a past event", () => {
      // The member's registration is unknown, so Retry is still an action.
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      renderAttendanceCheckResponse(container, failedCheckEvent);

      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
      expect(getReason(container)).to.equal(CHECK_FAILED_MESSAGE);
    });

    it("keeps the bar hidden for signed-out visitors on a canceled event", () => {
      const container = renderContainer({ dataset: { canceled: "true" }, phoneBar: true });
      renderAttendanceCheckResponse(container, signedOutEvent);

      expect(container.dataset.phoneBar).to.equal("hidden");
    });

    it("removes the hidden state for a refund state", () => {
      // A pending refund is disabled, but the user still needs to see its status.
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      renderAttendanceCheckResponse(
        container,
        enrollmentEvent({ refund_request_status: "pending", status: "attendee" }),
      );

      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
      expect(getReason(container)).to.equal(REFUND_PENDING_BAR_REASON);
      // The long copy stays as the desktop tooltip; only the phone bar is shortened.
      expect(container.querySelector('[data-attendance-role="refund-btn"]').title).to.equal(
        REFUND_PENDING_TITLE,
      );
    });

    it("removes the hidden state for an enabled action", () => {
      // A refund that can still be requested is an enabled action.
      const container = renderContainer({ dataset: { canceled: "true" }, phoneBar: true });
      renderAttendanceCheckResponse(
        container,
        enrollmentEvent({ can_request_refund: true, status: "attendee" }),
      );

      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
    });

    it("restores the hidden state when the action goes away", () => {
      // The refund offer lapses between two enrollment checks.
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      renderAttendanceCheckResponse(
        container,
        enrollmentEvent({ can_request_refund: true, status: "attendee" }),
      );
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "attendee" }));

      expect(container.dataset.phoneBar).to.equal("hidden");
    });

    it("treats Join meeting as the action on a started event", () => {
      // Cancel attendance is disabled, but Join meeting replaces it.
      const container = renderContainer({
        dataset: { attendeeMeetingAccessOpen: "true", isPast: "true" },
        phoneBar: true,
      });
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "attendee" }));

      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
    });

    it("treats Cancel checkout as the action on a past event", () => {
      // Continue to checkout is disabled, so the menu is what is left.
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      renderAttendanceCheckResponse(
        container,
        enrollmentEvent({ resume_checkout_url: "/checkout", status: "pending-payment" }),
      );

      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
      expect(getReason(container)).to.equal(PAST_TITLE);
    });

    it("writes nothing while availability has not hydrated", () => {
      // The response waits for availability, and the initial hidden state stays.
      const container = renderContainer({
        dataset: { availabilityHydrated: "false", isPast: "true" },
        phoneBar: true,
      });
      renderAttendanceCheckResponse(
        container,
        enrollmentEvent({ refund_request_status: "pending", status: "attendee" }),
      );

      expect(container.dataset.phoneBar).to.equal("hidden");
      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
    });

    it("shows Registration not open when an event has no ticket types", () => {
      // Signed-out visitors and signed-in guests on ticketless events both see Registration not open.
      const container = renderContainer({
        dataset: {
          attendeeApprovalRequired: "true",
          hasTicketTypes: "false",
          hasVisibleTicketTypes: "false",
          isSimpleRsvp: "false",
          ticketPurchaseAvailable: "false",
        },
      });
      const signinBtn = container.querySelector('[data-attendance-role="signin-btn"]');
      const attendBtn = container.querySelector('[data-attendance-role="attend-btn"]');

      renderAttendanceCheckResponse(container, signedOutEvent);
      expect(signinBtn.classList.contains("hidden")).to.equal(true);
      expect(attendBtn.classList.contains("hidden")).to.equal(false);
      expect(attendBtn.disabled).to.equal(true);
      expect(attendBtn.querySelector("[data-attendance-label]").textContent).to.equal(
        "Registration not open",
      );
      expect(attendBtn.title).to.equal("Registration is not open yet.");
      expect(getReason(container)).to.equal("Registration is not open yet.");

      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));
      expect(attendBtn.classList.contains("hidden")).to.equal(false);
      expect(attendBtn.disabled).to.equal(true);
      expect(attendBtn.querySelector("[data-attendance-label]").textContent).to.equal(
        "Registration not open",
      );
      expect(attendBtn.title).to.equal("Registration is not open yet.");
      expect(getReason(container)).to.equal("Registration is not open yet.");
    });

    it("keeps Invitation only distinct when invitation-only tiers exist", () => {
      const container = renderContainer({
        dataset: {
          hasTicketTypes: "true",
          hasVisibleTicketTypes: "false",
          isSimpleRsvp: "false",
          ticketPurchaseAvailable: "false",
        },
      });
      const attendBtn = container.querySelector('[data-attendance-role="attend-btn"]');

      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));
      expect(attendBtn.disabled).to.equal(true);
      expect(attendBtn.querySelector("[data-attendance-label]").textContent).to.equal("Invitation only");
    });

    it("uses the registration window title when a ticketless event also has a closed window", () => {
      const container = renderContainer({
        dataset: {
          hasTicketTypes: "false",
          hasVisibleTicketTypes: "false",
          isSimpleRsvp: "false",
          registrationWindowOpen: "false",
          registrationWindowUnavailableTitle: "Registration opens Jan 1, 2099.",
          ticketPurchaseAvailable: "false",
        },
      });
      const attendBtn = container.querySelector('[data-attendance-role="attend-btn"]');

      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));
      expect(attendBtn.disabled).to.equal(true);
      expect(attendBtn.querySelector("[data-attendance-label]").textContent).to.equal(
        "Registration not open",
      );
      expect(attendBtn.title).to.equal("Registration opens Jan 1, 2099.");
    });

    it("shows canceled or past states instead of Registration not open for ticketless events", () => {
      const canceledContainer = renderContainer({
        dataset: {
          canceled: "true",
          hasTicketTypes: "false",
          hasVisibleTicketTypes: "false",
          isSimpleRsvp: "false",
        },
      });
      renderAttendanceCheckResponse(canceledContainer, enrollmentEvent({ status: "guest" }));
      const canceledBtn = canceledContainer.querySelector('[data-attendance-role="attend-btn"]');
      expect(canceledBtn.disabled).to.equal(true);
      expect(canceledBtn.querySelector("[data-attendance-label]").textContent).to.equal("Get ticket");
      expect(canceledBtn.title).to.equal("This event has been canceled.");

      for (const status of ["guest", "signed_out"]) {
        const pastContainer = renderContainer({
          dataset: {
            hasTicketTypes: "false",
            hasVisibleTicketTypes: "false",
            isPast: "true",
            isSimpleRsvp: "false",
          },
        });
        renderAttendanceCheckResponse(pastContainer, enrollmentEvent({ status }));
        const pastBtn = pastContainer.querySelector('[data-attendance-role="attend-btn"]');
        expect(pastBtn.disabled).to.equal(true);
        expect(pastBtn.querySelector("[data-attendance-label]").textContent).to.equal("Get ticket");
        expect(pastBtn.title).to.equal(PAST_TITLE);
      }
    });
  });

  describe("off phones", () => {
    beforeEach(() => {
      media = stubMatchMedia();
    });

    it("never writes the bar state", () => {
      // Render the states that write on phones.
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      const refund = enrollmentEvent({ refund_request_status: "pending", status: "attendee" });
      renderAttendanceCheckResponse(container, refund);

      // The server's attribute stays as rendered, and no reason is written.
      expect(container.dataset.phoneBar).to.equal("hidden");
      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
      expect(getReason(container)).to.equal("");
    });

    it("does not add the attribute to a past event rendered without it", () => {
      const container = renderContainer({ dataset: { isPast: "true" } });
      renderAttendanceCheckResponse(container, enrollmentEvent({ status: "attendee" }));

      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
    });
  });

  describe("phone query listener", () => {
    /**
     * Loads a fresh module under a false phone query, stubbed before the import reads it.
     * @param {string} id Cache-busting module id.
     * @returns {Promise<object>} Fresh module.
     */
    const loadWithFakeQuery = (id) => {
      media = stubMatchMedia();
      return import(`/static/js/event/attendance/status-renderer.js?test=${id}`);
    };

    it("keeps exactly one listener and re-runs the bar on rotation into a phone", async () => {
      // Render in landscape, where the query is false and nothing is written.
      const module = await loadWithFakeQuery("rotate");
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      module.renderAttendanceCheckResponse(
        container,
        enrollmentEvent({ refund_request_status: "pending", status: "attendee" }),
      );
      expect(media.listeners(PHONE_MEDIA_QUERY).size).to.equal(1);
      expect(container.dataset.phoneBar).to.equal("hidden");

      // Rotate, so the query turns true.
      media.setMatches(PHONE_MEDIA_QUERY, true);

      expect(container.hasAttribute("data-phone-bar")).to.equal(false);
      expect(getReason(container)).to.equal(REFUND_PENDING_BAR_REASON);
    });

    it("writes nothing when the query turns false", async () => {
      // Render a disabled state in landscape, then fire the false transition.
      const module = await loadWithFakeQuery("leave");
      const container = renderContainer({ dataset: { capacity: "10", remainingCapacity: "0" } });
      module.renderAttendanceCheckResponse(container, enrollmentEvent({ status: "guest" }));
      media.setMatches(PHONE_MEDIA_QUERY, false);

      expect(container.hasAttribute("data-bar-reason")).to.equal(false);
    });

    it("skips containers that have no response yet", async () => {
      // A pending response is not the last rendered one.
      await loadWithFakeQuery("pending");
      const container = renderContainer({ dataset: { isPast: "true" }, phoneBar: true });
      storePendingAttendanceCheckResponse(container, enrollmentEvent({ status: "attendee" }));
      media.setMatches(PHONE_MEDIA_QUERY, true);

      expect(container.dataset.phoneBar).to.equal("hidden");
    });
  });

  it("toggles phone:flex with xl:flex on the join link, never statically", () => {
    // Show and hide meeting access.
    const container = renderContainer();
    const joinLink = container.querySelector("[data-join-link]");
    const meta = { ...getAttendanceMeta(container), attendeeMeetingAccessOpen: true };

    renderMeetingDetails(true, meta);
    expect(joinLink.classList.contains("phone:flex")).to.equal(true);
    expect(joinLink.classList.contains("xl:flex")).to.equal(true);

    renderMeetingDetails(false, meta);
    expect(joinLink.classList.contains("phone:flex")).to.equal(false);
    expect(joinLink.classList.contains("hidden")).to.equal(true);
  });
});
