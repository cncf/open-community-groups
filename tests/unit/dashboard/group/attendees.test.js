import { expect } from "@open-wc/testing";

import { clearDatasetReady } from "/static/js/common/dom.js";
import "/static/js/dashboard/group/attendees.js";
import { resolveAttendeesRoot } from "/static/js/dashboard/group/attendees/shared.js";
import { waitForMicrotask } from "/tests/unit/test-utils/async.js";
import { useDashboardTestEnv } from "/tests/unit/test-utils/env.js";
import {
  dispatchHtmxAfterRequest,
  dispatchHtmxBeforeRequest,
  dispatchHtmxLoad,
} from "/tests/unit/test-utils/htmx.js";
import { mockFetch } from "/tests/unit/test-utils/network.js";

describe("dashboard group attendees", () => {
  const env = useDashboardTestEnv({
    path: "/dashboard/group/attendees",
    withScroll: true,
    withSwal: true,
  });

  let fetchMock;

  beforeEach(() => {
    fetchMock = mockFetch();
  });

  afterEach(() => {
    fetchMock.restore();
  });

  // Initialize attendees ui for the test.
  const initializeAttendeesUi = () => {
    dispatchHtmxLoad();
  };

  const attendeeExternalPaymentMarkup = () => `
    <div id="attendees-content">
      <details data-actions-menu open>
        <summary>Attendee actions</summary>
        <button
          type="button"
          data-external-payment-open
          data-external-payment-url="/dashboard/group/events/event-1/purchases/purchase-1/external-payment"
          data-external-payment-attendee="Ana Lopez"
          data-external-payment-ticket="General admission"
          data-external-payment-amount="KRW 50000"
          data-external-payment-reference="aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee"
        >
          Mark payment received
        </button>
      </details>
      <div id="attendee-external-payment-modal" class="hidden" aria-hidden="true">
        <button id="close-attendee-external-payment-modal" type="button">Close</button>
        <div id="overlay-attendee-external-payment-modal"></div>
        <dl id="attendee-external-payment-summary">
          <dd id="attendee-external-payment-attendee"></dd>
          <dd id="attendee-external-payment-ticket"></dd>
          <dd id="attendee-external-payment-amount"></dd>
          <dd id="attendee-external-payment-reference"></dd>
        </dl>
        <form id="attendee-external-payment-form">
          <textarea id="attendee-external-payment-details" name="details" autofocus></textarea>
          <button id="cancel-attendee-external-payment-modal" type="button">Cancel</button>
          <button id="submit-attendee-external-payment" type="submit">Mark paid</button>
        </form>
      </div>
    </div>
  `;

  const attendeeRefundRejectMarkup = () => `
    <div id="attendees-content">
      <details data-actions-menu open>
        <summary>Attendee actions</summary>
        <button
          type="button"
          data-attendee-refund-reject-open
          data-refund-reject-url="/dashboard/group/refunds/purchase-1/reject"
          data-refund-attendee-name="Ana Lopez"
          data-refund-event-name="Community meetup"
        >
          Reject refund
        </button>
      </details>
      <div id="attendee-refund-reject-modal" class="hidden" aria-hidden="true">
        <button id="close-attendee-refund-reject-modal" type="button">Close</button>
        <div id="overlay-attendee-refund-reject-modal"></div>
        <form id="attendee-refund-reject-form" data-success-message="Refund request rejected.">
          <div id="attendee-refund-reject-name"></div>
          <div id="attendee-refund-reject-event"></div>
          <div id="attendee-refund-reject-external-note" class="hidden" hidden></div>
          <textarea id="attendee-refund-review-note" name="review_note" autofocus></textarea>
          <button id="cancel-attendee-refund-reject-modal" type="button">Cancel</button>
          <button type="submit">Reject refund</button>
        </form>
      </div>
    </div>
  `;

  const attendeeRefundApproveMarkup = () => `
    <div id="attendees-content">
      <details data-actions-menu open>
        <summary>Attendee actions</summary>
        <button
          type="button"
          data-attendee-refund-approve-open
          data-refund-approve-url="/dashboard/group/refunds/purchase-1/approve"
          data-refund-attendee-name="Ana Lopez"
          data-refund-event-name="Community meetup"
        >
          Approve refund
        </button>
      </details>
      <div id="attendee-refund-approve-modal" class="hidden" aria-hidden="true">
        <button id="close-attendee-refund-approve-modal" type="button">Close</button>
        <div id="overlay-attendee-refund-approve-modal"></div>
        <form id="attendee-refund-approve-form" data-success-message="Refund queued.">
          <div id="attendee-refund-approve-name"></div>
          <div id="attendee-refund-approve-event"></div>
          <div id="attendee-refund-approve-external-note" class="hidden" hidden></div>
          <textarea
            id="attendee-refund-approve-review-note"
            name="review_note"
            autofocus
          ></textarea>
          <button id="cancel-attendee-refund-approve-modal" type="button">Cancel</button>
          <button type="submit">Approve refund</button>
        </form>
      </div>
    </div>
  `;

  const attendeeInvitationMarkup = ({
    hasTicketOption = true,
    multipleTiers = false,
    singleTierUnavailable = false,
    ticketOptionDisabled = false,
  } = {}) => `
    <button id="open-attendee-invitation-modal" type="button">Invite</button>
    <div id="attendee-invitation-modal" class="hidden">
      <button id="close-attendee-invitation-modal" type="button">Close</button>
      <button id="cancel-attendee-invitation" type="button">Cancel</button>
      <div id="overlay-attendee-invitation-modal"></div>
      <form id="attendee-invitation-form">
        <label for="attendee-invitation-search-input">Search by name, username, or email</label>
        <user-search-field
          input-id="attendee-invitation-search-input"
          email-action-enabled
          email-action-text="Invite by email"
          persist-query-on-outside
          data-attendee-invitation-search
        ></user-search-field>
        <input type="hidden" name="user_id" id="attendee-invitation-user-id" disabled />
        <input type="hidden" name="email" id="attendee-invitation-email" disabled />
        <div id="attendee-invitation-selected-user"></div>
        <label for="attendee-invitation-ticket-type">Ticket type</label>
        <select id="attendee-invitation-ticket-type" name="event_ticket_type_id" required>
          <option value="">Select ticket type</option>
          ${
            hasTicketOption && !singleTierUnavailable
              ? `<option value="ticket-1" ${ticketOptionDisabled ? "disabled" : ""} ${!multipleTiers && !ticketOptionDisabled ? "selected" : ""}>General admission</option>`
              : ""
          }
        </select>
        <p data-attendee-invitation-ticket-empty class="hidden">
          No ticket types can be assigned.
        </p>
        <button id="submit-attendee-invitation" type="submit" disabled>Send invitation</button>
      </form>
    </div>
  `;

  const attendeeNotificationMarkup = (triggerMarkup) => `
    <div id="attendees-content">
      ${triggerMarkup}
      <div id="attendee-notification-modal" class="hidden"></div>
      <button id="close-attendee-notification-modal" type="button">Close</button>
      <button id="cancel-attendee-notification" type="button">Cancel</button>
      <div id="overlay-attendee-notification-modal"></div>
      <form id="attendee-notification-form">
        <p id="attendee-notification-recipient-summary" data-all-recipient-total="3"></p>
        <input id="attendee-notification-recipient-scope" type="hidden" name="recipient_scope" value="all" />
        <div id="attendee-notification-selected-fields"></div>
        <button id="submit-attendee-notification" type="submit">Send email</button>
      </form>
    </div>
  `;

  const attendeeSelectionMarkup = ({ eventId = "event-42", recipients = [] } = {}) => `
    <div id="attendees-content">
      <button id="attendee-email-actions-button" type="button">Send email</button>
      <div id="attendee-email-actions-menu" data-attendee-email-actions-dropdown class="hidden">
        <button type="button" data-attendee-email-selection-start data-event-id="${eventId}">
          Choose attendees
        </button>
      </div>
      <div data-attendee-email-selection-bar class="hidden">
        <span data-attendee-email-selection-count>0</span>
        <span data-attendee-email-selection-label>attendees selected</span>
        <button type="button" data-attendee-email-selection-clear>Clear</button>
        <button type="button" data-attendee-email-selection-cancel>Cancel</button>
        <button type="button" data-attendee-email-selection-send disabled>Continue</button>
      </div>
      <table>
        <thead>
          <tr>
            <th data-attendee-email-selection-column class="hidden">Select</th>
          </tr>
        </thead>
        <tbody>
          ${recipients
            .map(
              (recipient) => `
                <tr>
                  <td data-attendee-email-selection-column class="hidden">
                    <input
                      type="checkbox"
                      data-attendee-email-selection-checkbox
                      data-recipient-id="${recipient.id}"
                      data-recipient-name="${recipient.name}"
                      data-recipient-username="${recipient.username}"
                      data-recipient-email="${recipient.email}"
                      value="${recipient.id}"
                    />
                  </td>
                </tr>
              `,
            )
            .join("")}
        </tbody>
      </table>
      <div id="attendee-notification-modal" class="hidden"></div>
      <button id="close-attendee-notification-modal" type="button">Close</button>
      <button id="cancel-attendee-notification" type="button">Cancel</button>
      <div id="overlay-attendee-notification-modal"></div>
      <form id="attendee-notification-form">
        <p id="attendee-notification-recipient-summary" data-all-recipient-total="3"></p>
        <input id="attendee-notification-recipient-scope" type="hidden" name="recipient_scope" value="all" />
        <div id="attendee-notification-selected-fields"></div>
        <button id="submit-attendee-notification" type="submit">Send email</button>
      </form>
    </div>
  `;

  const attendeeSelectionInnerMarkup = (options = {}) => {
    const template = document.createElement("template");
    template.innerHTML = attendeeSelectionMarkup(options).trim();
    return template.content.firstElementChild?.innerHTML || "";
  };

  it("toggles and closes the attendee actions menu", () => {
    // Render an attendee actions menu with invitation and export options.
    document.body.innerHTML = `
      <div id="attendees-content">
        <button id="attendee-actions-button" type="button">
          More
        </button>
        <div id="attendee-actions-menu" data-attendee-actions-dropdown class="hidden">
          <button type="button">Invite attendee</button>
          <a href="/dashboard/group/events/event-42/attendees.csv" download>Download CSV</a>
        </div>
      </div>
    `;

    // Initialize the attendees behavior and read the menu controls.
    initializeAttendeesUi();
    const button = document.getElementById("attendee-actions-button");
    const dropdown = document.getElementById("attendee-actions-menu");

    // Open the menu and close it by selecting the export link.
    button.click();
    expect(dropdown.classList.contains("hidden")).to.equal(false);
    dropdown.querySelector("a")?.click();
    expect(dropdown.classList.contains("hidden")).to.equal(true);

    // Reopen the menu and close it by selecting the invitation action.
    button.click();
    expect(dropdown.classList.contains("hidden")).to.equal(false);
    dropdown.querySelector("button")?.click();
    expect(dropdown.classList.contains("hidden")).to.equal(true);

    // Reopen the menu and close it through an outside click.
    button.click();
    expect(dropdown.classList.contains("hidden")).to.equal(false);
    document.body.click();
    expect(dropdown.classList.contains("hidden")).to.equal(true);
  });

  it("binds attendee outside click cleanup once across swapped roots", () => {
    // Track document click listener bindings while attendees roots are swapped.
    const originalAddEventListener = document.addEventListener;
    let documentClickListeners = 0;
    document.addEventListener = function (type, listener, options) {
      if (type === "click") {
        documentClickListeners += 1;
      }

      return originalAddEventListener.call(this, type, listener, options);
    };
    clearDatasetReady(document.documentElement, "attendeeOutsideClickReady");

    try {
      // Initialize the first attendee root.
      document.body.innerHTML = `
        <div id="attendees-content">
          <button id="attendee-actions-button" type="button">More</button>
          <div id="attendee-actions-menu" data-attendee-actions-dropdown class="hidden"></div>
        </div>
      `;
      dispatchHtmxLoad(document.getElementById("attendees-content"));

      // Swap in a new attendee root and initialize again.
      document.body.innerHTML = `
        <div id="attendees-content">
          <button id="attendee-actions-button" type="button">More</button>
          <div id="attendee-actions-menu" data-attendee-actions-dropdown class="hidden"></div>
        </div>
      `;
      dispatchHtmxLoad(document.getElementById("attendees-content"));

      // Only one document listener owns outside-click cleanup for attendees.
      expect(documentClickListeners).to.equal(1);
    } finally {
      document.addEventListener = originalAddEventListener;
    }
  });

  it("toggles attendee row action menus for pending invitations", () => {
    // Render an attendees row with pending invitation actions.
    document.body.innerHTML = `
      <div id="attendees-content">
        <details data-actions-menu>
          <summary>
            More
          </summary>
          <div>
            <button
              id="cancel-invitation-user-1"
              type="button"
              hx-put="/dashboard/group/events/event-42/attendees/user-1/invitation/cancel"
              data-confirm-action
            >
              Cancel invitation
            </button>
          </div>
        </details>
      </div>
    `;

    initializeAttendeesUi();

    // Set up menu.
    const menu = document.querySelector("[data-actions-menu]");
    const trigger = menu.querySelector("summary");
    const cancelButton = document.getElementById("cancel-invitation-user-1");

    // Click the trigger.
    trigger.click();

    // Verify toggles attendee row action menus for pending invitations.
    expect(menu.open).to.equal(true);
    expect(cancelButton.getAttribute("hx-put")).to.equal(
      "/dashboard/group/events/event-42/attendees/user-1/invitation/cancel",
    );

    // Click the cancel button.
    cancelButton.click();
    expect(menu.open).to.equal(false);

    // Click the trigger.
    trigger.click();
    expect(menu.open).to.equal(true);

    // Click outside the open menu.
    document.body.click();
    expect(menu.open).to.equal(false);
  });

  it("updates the attendee notification endpoint before opening the modal", () => {
    // Render the DOM fixture for updating the attendee notification endpoint.
    document.body.innerHTML = `
      <div id="attendees-content">
        <button
          id="open-attendee-notification-modal"
          type="button"
          data-attendee-notification-open
          data-event-id="event-42"
          data-notification-scope="all"
        >
          Notify attendees
        </button>
        <div id="attendee-notification-modal" class="hidden"></div>
        <button id="close-attendee-notification-modal" type="button">Close</button>
        <button id="cancel-attendee-notification" type="button">Cancel</button>
        <div id="overlay-attendee-notification-modal"></div>
        <form id="attendee-notification-form"></form>
      </div>
    `;

    // Verify updates the attendee notification endpoint.
    initializeAttendeesUi();

    // Read the notification form that receives the attendee endpoint.
    const form = document.getElementById("attendee-notification-form");
    const modal = document.getElementById("attendee-notification-modal");
    document.getElementById("open-attendee-notification-modal")?.click();

    // Verify updates the attendee notification endpoint before opening the modal.
    expect(form.getAttribute("hx-post")).to.equal("/dashboard/group/notifications/event-42");
    expect(modal.classList.contains("hidden")).to.equal(false);
  });

  it("opens the attendee notification modal after the dashboard body is swapped", () => {
    // Prepare replacement body for opening the attendee notification modal.
    const replacementBody = document.createElement("body");
    replacementBody.innerHTML = `
      <div id="attendees-content">
        <button
          id="open-attendee-notification-modal"
          type="button"
          data-attendee-notification-open
          data-event-id="event-99"
          data-notification-scope="all"
        >
          Notify attendees
        </button>
        <div id="attendee-notification-modal" class="hidden"></div>
        <button id="close-attendee-notification-modal" type="button">Close</button>
        <button id="cancel-attendee-notification" type="button">Cancel</button>
        <div id="overlay-attendee-notification-modal"></div>
        <form id="attendee-notification-form"></form>
      </div>
    `;
    document.documentElement.replaceChild(replacementBody, document.body);

    // Verify opens the attendee notification modal.
    initializeAttendeesUi();
    document.getElementById("open-attendee-notification-modal")?.click();

    // Verify opens the attendee notification modal after the dashboard body.
    expect(document.getElementById("attendee-notification-form")?.getAttribute("hx-post")).to.equal(
      "/dashboard/group/notifications/event-99",
    );
    expect(document.getElementById("attendee-notification-modal")?.classList.contains("hidden")).to.equal(
      false,
    );
  });

  it("opens attendee notification with a row recipient preselected", async () => {
    // Render a confirmed attendee row action and the notification modal.
    document.body.innerHTML = attendeeNotificationMarkup(`
      <button
        type="button"
        data-attendee-notification-open
        data-event-id="event-42"
        data-notification-scope="selected"
        data-recipient-id="user-1"
        data-recipient-name="Ana Lopez"
        data-recipient-username="alopez"
        data-recipient-email="ana@example.test"
      >
        Send email
      </button>
    `);

    // Open the selected-recipient modal.
    initializeAttendeesUi();
    document.querySelector("[data-attendee-notification-open]")?.click();
    await waitForMicrotask();

    // Verify the row recipient is selected and submitted as a hidden field.
    expect(document.getElementById("attendee-notification-modal")?.classList.contains("hidden")).to.equal(
      false,
    );
    expect(document.getElementById("attendee-notification-recipient-scope")?.value).to.equal("selected");
    expect(document.getElementById("attendee-notification-recipient-summary")?.textContent).to.equal(
      "This email will be sent to 1 selected attendee.",
    );
    expect(
      document.querySelector('#attendee-notification-selected-fields input[name="recipient_user_ids[0]"]')
        ?.value,
    ).to.equal("user-1");
    expect(document.getElementById("submit-attendee-notification")?.disabled).to.equal(false);
    expect(fetchMock.calls).to.have.length(0);
  });

  it("opens the attendee email actions dropdown and starts table selection", () => {
    // Render attendees table selection controls.
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-43",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
      ],
    });

    // Start attendee selection from the email actions dropdown.
    initializeAttendeesUi();
    document.getElementById("attendee-email-actions-button")?.click();

    const dropdown = document.querySelector("[data-attendee-email-actions-dropdown]");
    expect(dropdown.classList.contains("hidden")).to.equal(false);

    document.querySelector("[data-attendee-email-selection-start]")?.click();

    const bar = document.querySelector("[data-attendee-email-selection-bar]");
    const column = document.querySelector("[data-attendee-email-selection-column]");
    const checkbox = document.querySelector("[data-attendee-email-selection-checkbox]");
    const headerSend = document.getElementById("attendee-email-actions-button");
    expect(dropdown.classList.contains("hidden")).to.equal(true);
    expect(bar.classList.contains("hidden")).to.equal(false);
    expect(column.classList.contains("hidden")).to.equal(false);
    expect(document.activeElement).to.equal(checkbox);
    expect(headerSend?.textContent).to.equal("Send email");
    expect(headerSend?.disabled).to.equal(true);
    expect(document.querySelector("[data-attendee-email-selection-send]")?.disabled).to.equal(true);
  });

  it("opens attendee notification from selected table attendees", () => {
    // Render selectable attendee rows and the notification modal.
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-44",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
        {
          email: "bo@example.test",
          id: "user-2",
          name: "Bo Chen",
          username: "bchen",
        },
      ],
    });

    // Select both attendees and open the notification modal from the bar.
    initializeAttendeesUi();
    document.querySelector("[data-attendee-email-selection-start]")?.click();
    document.querySelectorAll("[data-attendee-email-selection-checkbox]").forEach((checkbox) => {
      checkbox.checked = true;
      checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(document.querySelector("[data-attendee-email-selection-count]")?.textContent).to.equal("2");
    expect(document.querySelector("[data-attendee-email-selection-send]")?.disabled).to.equal(false);

    document.querySelector("[data-attendee-email-selection-send]")?.click();

    // Verify selected attendees are submitted as hidden fields.
    expect(document.getElementById("attendee-notification-modal")?.classList.contains("hidden")).to.equal(
      false,
    );
    expect(document.getElementById("attendee-notification-form")?.getAttribute("hx-post")).to.equal(
      "/dashboard/group/notifications/event-44",
    );
    expect(document.getElementById("attendee-notification-recipient-scope")?.value).to.equal("selected");
    expect(document.getElementById("attendee-notification-recipient-summary")?.textContent).to.equal(
      "This email will be sent to 2 selected attendees.",
    );
    expect(
      [...document.querySelectorAll("#attendee-notification-selected-fields input")].map(
        (input) => input.value,
      ),
    ).to.deep.equal(["user-1", "user-2"]);
  });

  it("opens the shared badge modal for chosen badge-eligible attendees", () => {
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-badges",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
        {
          email: "bo@example.test",
          id: "user-2",
          name: "Bo Chen",
          username: "bchen",
        },
      ],
    });
    const start = document.querySelector("[data-attendee-email-selection-start]");
    start.dataset.selectionAction = "badge";
    const checkboxes = document.querySelectorAll("[data-attendee-email-selection-checkbox]");
    checkboxes[0].dataset.badgeEligible = "true";
    checkboxes[0].dataset.emailEligible = "false";
    checkboxes[1].dataset.badgeEligible = "false";
    checkboxes[1].dataset.emailEligible = "true";
    const badgeHeader = document.createElement("button");
    badgeHeader.id = "attendee-badge-actions-button";
    document.getElementById("attendees-content")?.prepend(badgeHeader);
    const modal = document.createElement("badge-award-modal");
    let openInput;
    modal.open = (input) => {
      openInput = input;
    };
    document.body.append(modal);

    initializeAttendeesUi();
    start.click();

    expect(checkboxes[0].classList.contains("hidden")).to.equal(false);
    expect(checkboxes[1].classList.contains("hidden")).to.equal(true);
    checkboxes[0].checked = true;
    checkboxes[0].dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector("[data-attendee-email-selection-send]")?.click();

    expect(openInput.eventId).to.equal("event-badges");
    expect(openInput.userIds).to.deep.equal(["user-1"]);
    expect(document.getElementById("attendee-notification-modal")?.classList.contains("hidden")).to.equal(
      true,
    );
  });

  it("keeps selected attendees across table refreshes for the same event", () => {
    // Render the first attendee table page and select one attendee.
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-45",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
      ],
    });

    initializeAttendeesUi();
    document.querySelector("[data-attendee-email-selection-start]")?.click();
    const initialCheckbox = document.querySelector("[data-attendee-email-selection-checkbox]");
    initialCheckbox.checked = true;
    initialCheckbox.dispatchEvent(new Event("change", { bubbles: true }));
    expect(document.querySelector("[data-attendee-email-selection-count]")?.textContent).to.equal("1");
    expect(document.querySelector("[data-attendee-email-selection-label]")?.textContent).to.equal(
      "attendee selected",
    );

    // Swap in a refreshed table page for the same event.
    const attendeesRoot = document.getElementById("attendees-content");
    attendeesRoot.innerHTML = attendeeSelectionInnerMarkup({
      eventId: "event-45",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
        {
          email: "bo@example.test",
          id: "user-2",
          name: "Bo Chen",
          username: "bchen",
        },
      ],
    });
    dispatchHtmxLoad(attendeesRoot);

    const refreshedCheckboxes = document.querySelectorAll("[data-attendee-email-selection-checkbox]");
    expect(
      document.querySelector("[data-attendee-email-selection-bar]")?.classList.contains("hidden"),
    ).to.equal(false);
    expect(refreshedCheckboxes[0].checked).to.equal(true);
    expect(refreshedCheckboxes[1].checked).to.equal(false);
    expect(document.querySelector("[data-attendee-email-selection-count]")?.textContent).to.equal("1");
  });

  it("clears selected attendees when the refreshed table belongs to another event", () => {
    // Render a selectable attendees table for the original event.
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-42",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
      ],
    });

    initializeAttendeesUi();
    document.querySelector("[data-attendee-email-selection-start]")?.click();
    const initialCheckbox = document.querySelector("[data-attendee-email-selection-checkbox]");
    initialCheckbox.checked = true;
    initialCheckbox.dispatchEvent(new Event("change", { bubbles: true }));

    // Swap to a different event and verify selection mode resets.
    const attendeesRoot = document.getElementById("attendees-content");
    attendeesRoot.innerHTML = attendeeSelectionInnerMarkup({
      eventId: "event-99",
      recipients: [
        {
          email: "cyd@example.test",
          id: "user-3",
          name: "Cyd Diaz",
          username: "cdiaz",
        },
      ],
    });
    dispatchHtmxLoad(attendeesRoot);

    expect(
      document.querySelector("[data-attendee-email-selection-bar]")?.classList.contains("hidden"),
    ).to.equal(true);
    expect(document.querySelector("[data-attendee-email-selection-checkbox]")?.checked).to.equal(false);
    expect(document.querySelector("[data-attendee-email-selection-count]")?.textContent).to.equal("0");
    expect(document.querySelector("[data-attendee-email-selection-label]")?.textContent).to.equal(
      "attendees selected",
    );
  });

  it("clears and cancels attendee email selection", () => {
    // Render attendee selection controls.
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-77",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
      ],
    });

    // Clear keeps selection mode open, while cancel exits it.
    initializeAttendeesUi();
    document.querySelector("[data-attendee-email-selection-start]")?.click();
    const checkbox = document.querySelector("[data-attendee-email-selection-checkbox]");
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));

    document.querySelector("[data-attendee-email-selection-clear]")?.click();
    expect(
      document.querySelector("[data-attendee-email-selection-bar]")?.classList.contains("hidden"),
    ).to.equal(false);
    expect(checkbox.checked).to.equal(false);
    expect(document.querySelector("[data-attendee-email-selection-count]")?.textContent).to.equal("0");
    expect(document.querySelector("[data-attendee-email-selection-send]")?.disabled).to.equal(true);

    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector("[data-attendee-email-selection-cancel]")?.click();

    expect(
      document.querySelector("[data-attendee-email-selection-bar]")?.classList.contains("hidden"),
    ).to.equal(true);
    expect(checkbox.checked).to.equal(false);
    expect(document.getElementById("attendee-email-actions-button")?.disabled).to.equal(false);
    expect(document.activeElement).to.equal(document.getElementById("attendee-email-actions-button"));
  });

  it("resets attendee email selection after a successful selected-recipient send", () => {
    // Render selected attendee notification controls.
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-88",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
      ],
    });

    // Send to a selected attendee and dispatch a successful response.
    initializeAttendeesUi();
    document.querySelector("[data-attendee-email-selection-start]")?.click();
    const checkbox = document.querySelector("[data-attendee-email-selection-checkbox]");
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector("[data-attendee-email-selection-send]")?.click();

    const form = document.getElementById("attendee-notification-form");
    dispatchHtmxAfterRequest(form, { status: 200 });

    expect(env.current.swal.calls[0]).to.include({
      text: "Email sent successfully to selected attendees!",
      icon: "success",
    });
    expect(document.getElementById("attendee-notification-modal")?.classList.contains("hidden")).to.equal(
      true,
    );
    expect(
      document.querySelector("[data-attendee-email-selection-bar]")?.classList.contains("hidden"),
    ).to.equal(true);
    expect(checkbox.checked).to.equal(false);
    expect(document.getElementById("attendee-notification-recipient-scope")?.value).to.equal("all");
    expect(document.querySelectorAll("#attendee-notification-selected-fields input")).to.have.length(0);
  });

  it("leaves attendee email selection active after a failed selected-recipient send", () => {
    // Render selected attendee notification controls.
    document.body.innerHTML = attendeeSelectionMarkup({
      eventId: "event-89",
      recipients: [
        {
          email: "ana@example.test",
          id: "user-1",
          name: "Ana Lopez",
          username: "alopez",
        },
      ],
    });

    // Send to a selected attendee and dispatch a failed response.
    initializeAttendeesUi();
    document.querySelector("[data-attendee-email-selection-start]")?.click();
    const checkbox = document.querySelector("[data-attendee-email-selection-checkbox]");
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    document.querySelector("[data-attendee-email-selection-send]")?.click();

    const form = document.getElementById("attendee-notification-form");
    dispatchHtmxAfterRequest(form, { status: 500, responseText: "Nope" });

    expect(env.current.swal.calls[0]).to.include({
      text: "Nope",
      icon: "error",
    });
    expect(document.getElementById("attendee-notification-modal")?.classList.contains("hidden")).to.equal(
      false,
    );
    expect(
      document.querySelector("[data-attendee-email-selection-bar]")?.classList.contains("hidden"),
    ).to.equal(false);
    expect(checkbox.checked).to.equal(true);
    document.querySelector("[data-attendee-email-selection-cancel]")?.click();
  });

  it("opens attendee notification for all eligible attendees", () => {
    // Render the all-recipient notification trigger.
    document.body.innerHTML = attendeeNotificationMarkup(`
      <button
        type="button"
        data-attendee-notification-open
        data-event-id="event-42"
        data-notification-scope="all"
        data-notification-recipient-total="3"
      >
        Send email
      </button>
    `);

    initializeAttendeesUi();
    document.querySelector("[data-attendee-notification-open]")?.click();

    expect(document.getElementById("attendee-notification-modal")?.classList.contains("hidden")).to.equal(
      false,
    );
    expect(document.getElementById("attendee-notification-recipient-scope")?.value).to.equal("all");
    expect(document.getElementById("attendee-notification-recipient-summary")?.textContent).to.equal(
      "This email will be sent to 3 eligible attendees.",
    );
    expect(document.querySelectorAll("#attendee-notification-selected-fields input")).to.have.length(0);
    expect(document.getElementById("submit-attendee-notification")?.disabled).to.equal(false);
  });

  it("opens the attendee answers modal with copied answers", () => {
    // Render the attendee answers trigger and modal.
    document.body.innerHTML = `
      <div id="attendees-content">
        <details data-actions-menu open>
          <summary>Attendee actions</summary>
          <button
            type="button"
            data-answers-open
            data-answers-source="attendee-answers-user-1"
            data-answers-name="Ana Lopez"
          >
            View answers
          </button>
          <div id="attendee-answers-user-1" hidden>
            <ol>
              <li>
                <h4>Tell us about your experience</h4>
                <div>Free text</div>
                <div>Very positive.</div>
              </li>
            </ol>
          </div>
        </details>
        <div id="attendee-answers-modal" class="hidden">
          <button id="close-attendee-answers-modal" type="button">Close</button>
          <button id="cancel-attendee-answers-modal" type="button">Cancel</button>
          <div id="overlay-attendee-answers-modal"></div>
          <div id="attendee-answers-name"></div>
          <div id="attendee-answers-content"></div>
        </div>
      </div>
    `;

    initializeAttendeesUi();
    document.querySelector("[data-answers-open]")?.click();

    // Set up modal.
    const modal = document.getElementById("attendee-answers-modal");
    const content = document.getElementById("attendee-answers-content");
    const actionsMenu = document.querySelector("[data-actions-menu]");

    // Verify opens the attendee answers modal with copied answers.
    expect(modal.classList.contains("hidden")).to.equal(false);
    expect(actionsMenu.open).to.equal(false);
    expect(document.getElementById("attendee-answers-name")?.textContent).to.equal("Ana Lopez");
    expect(content.textContent).to.include("Tell us about your experience");
    expect(content.textContent).to.include("Very positive.");

    // Click the cancel attendee answers modal button.
    document.getElementById("cancel-attendee-answers-modal")?.click();
    expect(modal.classList.contains("hidden")).to.equal(true);
  });

  it("does not treat invitation request pages as the attendees root", () => {
    // Render a Requests tab fragment without attendees content.
    document.body.innerHTML = `
      <div id="invitation-requests-refresh" data-events-list-page>
        <button type="button" data-answers-open>View answers</button>
        <div id="invitation-request-answers-modal" class="hidden"></div>
      </div>
    `;
    const requestsRoot = document.getElementById("invitation-requests-refresh");

    // Check attendee features stay unbound on the Requests tab.
    expect(resolveAttendeesRoot(requestsRoot)).to.equal(null);
    expect(resolveAttendeesRoot(document)).to.equal(null);
    dispatchHtmxLoad(requestsRoot);
    expect(requestsRoot.dataset.attendeeAnswersModalReady).to.equal(undefined);
    expect(requestsRoot.dataset.attendeeActionsMenuReady).to.equal(undefined);
  });

  it("reports mark-paid failures and closes the modal after success", () => {
    // Open the mark-paid modal, then complete the HTMX request.
    const originalHtmx = window.htmx;
    window.htmx = { process: () => {} };
    document.body.innerHTML = attendeeExternalPaymentMarkup();
    initializeAttendeesUi();
    document.querySelector("[data-external-payment-open]")?.click();
    const form = document.getElementById("attendee-external-payment-form");
    const modal = document.getElementById("attendee-external-payment-modal");
    const details = document.getElementById("attendee-external-payment-details");
    const submit = document.getElementById("submit-attendee-external-payment");

    try {
      details.value = "Bank ref 123";
      submit.disabled = true;

      dispatchHtmxAfterRequest(form, {
        status: 422,
        responseText: "purchase hold has expired",
      });
      expect(modal?.classList.contains("hidden")).to.equal(false);
      expect(details.value).to.equal("Bank ref 123");
      expect(submit.disabled).to.equal(false);
      expect(env.current.swal.calls.at(-1)?.icon).to.equal("error");
      expect(env.current.swal.calls.at(-1)?.html).to.include("purchase hold has expired");

      dispatchHtmxAfterRequest(form, { status: 204 });
      expect(modal?.classList.contains("hidden")).to.equal(true);
      expect(form?.hasAttribute("hx-post")).to.equal(false);
      expect(details.value).to.equal("");
      expect(submit.disabled).to.equal(false);
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("keeps a newer mark-paid modal open when an earlier response arrives", () => {
    // Start one request before selecting a different purchase in the shared modal.
    const originalHtmx = window.htmx;
    window.htmx = { process: () => {} };
    document.body.innerHTML = attendeeExternalPaymentMarkup();
    const firstTrigger = document.querySelector("[data-external-payment-open]");
    const secondTrigger = firstTrigger.cloneNode(true);
    secondTrigger.dataset.externalPaymentUrl =
      "/dashboard/group/events/event-1/purchases/purchase-2/external-payment";
    secondTrigger.dataset.externalPaymentAttendee = "Ada Morgan";
    firstTrigger.after(secondTrigger);
    initializeAttendeesUi();

    try {
      firstTrigger.click();
      const form = document.getElementById("attendee-external-payment-form");
      const firstRequest = {};
      dispatchHtmxBeforeRequest(form, { xhr: firstRequest });
      secondTrigger.click();

      form.dispatchEvent(
        new CustomEvent("htmx:afterRequest", {
          bubbles: true,
          detail: { xhr: Object.assign(firstRequest, { status: 204 }) },
        }),
      );

      expect(
        document.getElementById("attendee-external-payment-modal")?.classList.contains("hidden"),
      ).to.equal(false);
      expect(form.getAttribute("hx-post")).to.equal(
        "/dashboard/group/events/event-1/purchases/purchase-2/external-payment",
      );
      expect(document.getElementById("attendee-external-payment-attendee")?.textContent).to.equal(
        "Ada Morgan",
      );
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("traps keyboard focus inside the open mark-paid modal", () => {
    // Open the modal and move forward from its final focus target.
    const originalHtmx = window.htmx;
    window.htmx = { process: () => {} };
    document.body.innerHTML = attendeeExternalPaymentMarkup();
    initializeAttendeesUi();

    try {
      document.querySelector("[data-external-payment-open]")?.click();
      const submit = document.getElementById("submit-attendee-external-payment");
      submit.focus();
      const tabEvent = new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Tab",
      });
      document.getElementById("attendees-content")?.dispatchEvent(tabEvent);

      expect(tabEvent.defaultPrevented).to.equal(true);
      expect(document.activeElement).to.equal(
        document.getElementById("close-attendee-external-payment-modal"),
      );
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("does not duplicate active external payment handling when the same root reloads", () => {
    // Initialize the same attendees root twice before opening the modal.
    const originalHtmx = window.htmx;
    const processCalls = [];
    window.htmx = { process: (element) => processCalls.push(element?.id) };
    document.body.innerHTML = attendeeExternalPaymentMarkup();
    const attendeesRoot = document.getElementById("attendees-content");

    try {
      dispatchHtmxLoad(attendeesRoot);
      dispatchHtmxLoad(attendeesRoot);
      document.querySelector("[data-external-payment-open]")?.click();

      expect(processCalls).to.deep.equal(["attendee-external-payment-form"]);
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("opens the external payment modal with the selected attendee context", () => {
    // Mock HTMX processing before opening the mark-paid modal.
    const originalHtmx = window.htmx;
    const processCalls = [];
    window.htmx = {
      process: (element) => processCalls.push(element?.id),
    };
    document.body.innerHTML = attendeeExternalPaymentMarkup();
    initializeAttendeesUi();
    document.getElementById("attendee-external-payment-details").value = "stale";

    try {
      document.querySelector("[data-external-payment-open]")?.click();

      const form = document.getElementById("attendee-external-payment-form");
      expect(
        document.getElementById("attendee-external-payment-modal")?.classList.contains("hidden"),
      ).to.equal(false);
      expect(form?.getAttribute("hx-post")).to.equal(
        "/dashboard/group/events/event-1/purchases/purchase-1/external-payment",
      );
      const expectedAmount = new Intl.NumberFormat(undefined, {
        currency: "KRW",
        style: "currency",
      }).format(50000);
      expect(document.getElementById("attendee-external-payment-attendee")?.textContent).to.equal(
        "Ana Lopez",
      );
      expect(document.getElementById("attendee-external-payment-ticket")?.textContent).to.equal(
        "General admission",
      );
      expect(document.getElementById("attendee-external-payment-amount")?.textContent).to.equal(
        expectedAmount,
      );
      expect(document.getElementById("attendee-external-payment-reference")?.textContent).to.equal(
        "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      );
      expect(document.getElementById("attendee-external-payment-details")?.value).to.equal("");
      expect(document.activeElement).to.equal(document.getElementById("attendee-external-payment-details"));
      expect(processCalls).to.deep.equal(["attendee-external-payment-form"]);
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("opens refund rejection with the selected attendee context", () => {
    // Mock HTMX processing before rendering the rejection modal.
    const originalHtmx = window.htmx;
    const processCalls = [];
    window.htmx = {
      process: (element) => processCalls.push(element?.id),
    };
    document.body.innerHTML = attendeeRefundRejectMarkup();
    initializeAttendeesUi();
    document.getElementById("attendee-refund-review-note").value = "stale";

    try {
      // Open the refund rejection from the attendee actions menu.
      document.querySelector("[data-attendee-refund-reject-open]")?.click();

      // Verify the endpoint, context, reset state, and focus contract.
      const form = document.getElementById("attendee-refund-reject-form");
      expect(document.getElementById("attendee-refund-reject-modal")?.classList.contains("hidden")).to.equal(
        false,
      );
      expect(form?.getAttribute("hx-put")).to.equal("/dashboard/group/refunds/purchase-1/reject");
      expect(document.getElementById("attendee-refund-reject-name")?.textContent).to.equal("Ana Lopez");
      expect(document.getElementById("attendee-refund-reject-event")?.textContent).to.equal(
        "Community meetup",
      );
      expect(document.getElementById("attendee-refund-review-note")?.value).to.equal("");
      expect(document.activeElement).to.equal(document.getElementById("attendee-refund-review-note"));
      expect(processCalls).to.deep.equal(["attendee-refund-reject-form"]);
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("resets external refund copy when the next attendee approval uses Stripe", () => {
    // Open external approval and rejection forms for the same refund workflow.
    const originalHtmx = window.htmx;
    window.htmx = { process: () => {} };

    try {
      document.body.innerHTML = attendeeRefundApproveMarkup();
      initializeAttendeesUi();
      const approveTrigger = document.querySelector("[data-attendee-refund-approve-open]");
      const approveForm = document.getElementById("attendee-refund-approve-form");
      const approveExternalNote = document.getElementById("attendee-refund-approve-external-note");
      approveTrigger.dataset.refundExternal = "true";
      approveTrigger.click();
      expect(approveForm?.dataset.successMessage).to.equal("Refund recorded. Attendance canceled.");
      expect(approveExternalNote?.hidden).to.equal(false);
      expect(approveExternalNote?.classList.contains("hidden")).to.equal(false);

      document.getElementById("close-attendee-refund-approve-modal")?.click();
      approveTrigger.dataset.refundExternal = "false";
      approveTrigger.click();
      expect(approveForm?.dataset.successMessage).to.equal("Refund queued.");
      expect(approveExternalNote?.hidden).to.equal(true);
      expect(approveExternalNote?.classList.contains("hidden")).to.equal(true);

      document.body.innerHTML = attendeeRefundRejectMarkup();
      initializeAttendeesUi();
      const rejectTrigger = document.querySelector("[data-attendee-refund-reject-open]");
      const rejectExternalNote = document.getElementById("attendee-refund-reject-external-note");
      rejectTrigger.dataset.refundExternal = "true";
      rejectTrigger.click();
      expect(document.getElementById("attendee-refund-reject-form")?.dataset.successMessage).to.equal(
        "Refund request rejected.",
      );
      expect(rejectExternalNote?.hidden).to.equal(false);
      expect(rejectExternalNote?.classList.contains("hidden")).to.equal(false);
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("restores external payment modal controls when dismissed", () => {
    // Open the mark-paid modal, then dismiss it through cancel, Escape, and close.
    const originalHtmx = window.htmx;
    window.htmx = { process: () => {} };
    document.body.innerHTML = attendeeExternalPaymentMarkup();
    initializeAttendeesUi();
    const attendeesRoot = document.getElementById("attendees-content");
    const form = document.getElementById("attendee-external-payment-form");
    const modal = document.getElementById("attendee-external-payment-modal");
    const details = document.getElementById("attendee-external-payment-details");
    const submit = document.getElementById("submit-attendee-external-payment");

    const reopenWithDirtyState = () => {
      document.querySelector("[data-external-payment-open]")?.click();
      details.value = "Wire confirmation";
      submit.disabled = true;
      expect(modal?.classList.contains("hidden")).to.equal(false);
      expect(form?.getAttribute("hx-post")).to.equal(
        "/dashboard/group/events/event-1/purchases/purchase-1/external-payment",
      );
    };

    const expectRestoredClosedState = () => {
      expect(modal?.classList.contains("hidden")).to.equal(true);
      expect(form?.hasAttribute("hx-post")).to.equal(false);
      expect(details.value).to.equal("");
      expect(submit.disabled).to.equal(false);
    };

    try {
      reopenWithDirtyState();
      document.getElementById("cancel-attendee-external-payment-modal")?.click();
      expectRestoredClosedState();

      reopenWithDirtyState();
      attendeesRoot.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, key: "Escape" }));
      expectRestoredClosedState();

      reopenWithDirtyState();
      document.getElementById("close-attendee-external-payment-modal")?.click();
      expectRestoredClosedState();
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("normalizes and preserves the attendee refund approval note", () => {
    // Render and open the attendee refund approval modal.
    const originalHtmx = window.htmx;
    const processCalls = [];
    window.htmx = { process: (element) => processCalls.push(element?.id) };
    document.body.innerHTML = attendeeRefundApproveMarkup();
    initializeAttendeesUi();
    document.querySelector("[data-attendee-refund-approve-open]")?.click();
    const form = document.getElementById("attendee-refund-approve-form");
    const modal = document.getElementById("attendee-refund-approve-modal");
    const reviewNote = document.getElementById("attendee-refund-approve-review-note");

    try {
      // Verify the endpoint, context, and focus contract.
      expect(modal?.classList.contains("hidden")).to.equal(false);
      expect(form?.getAttribute("hx-put")).to.equal("/dashboard/group/refunds/purchase-1/approve");
      expect(document.getElementById("attendee-refund-approve-name")?.textContent).to.equal("Ana Lopez");
      expect(document.getElementById("attendee-refund-approve-event")?.textContent).to.equal(
        "Community meetup",
      );
      expect(document.activeElement).to.equal(reviewNote);
      expect(processCalls).to.deep.equal(["attendee-refund-approve-form"]);

      // Trim the note and preserve it after a failed request.
      reviewNote.value = "  Approved by organizer  ";
      const configRequestEvent = new CustomEvent("htmx:configRequest", {
        bubbles: true,
        detail: {
          parameters: { review_note: "  Approved by organizer  " },
          unfilteredParameters: { review_note: "  Approved by organizer  " },
        },
      });
      form.dispatchEvent(configRequestEvent);
      expect(configRequestEvent.detail.parameters.review_note).to.equal("Approved by organizer");
      dispatchHtmxAfterRequest(form, { status: 422 });
      expect(modal?.classList.contains("hidden")).to.equal(false);
      expect(reviewNote.value).to.equal("Approved by organizer");

      // Close after success and restore focus to the row menu.
      dispatchHtmxAfterRequest(form, { status: 204 });
      expect(modal?.classList.contains("hidden")).to.equal(true);
      expect(document.activeElement).to.equal(document.querySelector("[data-actions-menu] summary"));
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("does not duplicate active refund handling when the same root reloads", () => {
    // Render one active approval flow and initialize its root twice.
    const originalHtmx = window.htmx;
    const processCalls = [];
    window.htmx = { process: (element) => processCalls.push(element?.id) };
    document.body.innerHTML = attendeeRefundApproveMarkup();
    const attendeesRoot = document.getElementById("attendees-content");

    try {
      dispatchHtmxLoad(attendeesRoot);
      dispatchHtmxLoad(attendeesRoot);
      document.querySelector("[data-attendee-refund-approve-open]")?.click();

      // Verify one listener processes the active approval form once.
      expect(processCalls).to.deep.equal(["attendee-refund-approve-form"]);
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("normalizes and preserves the attendee refund rejection note", () => {
    // Render and open the attendee refund rejection modal.
    const originalHtmx = window.htmx;
    window.htmx = { process: () => {} };
    document.body.innerHTML = attendeeRefundRejectMarkup();
    initializeAttendeesUi();
    document.querySelector("[data-attendee-refund-reject-open]")?.click();
    const form = document.getElementById("attendee-refund-reject-form");
    const modal = document.getElementById("attendee-refund-reject-modal");
    const reviewNote = document.getElementById("attendee-refund-review-note");

    try {
      // Omit a whitespace-only optional note.
      reviewNote.value = "   ";
      const blankConfigRequestEvent = new CustomEvent("htmx:configRequest", {
        bubbles: true,
        detail: {
          parameters: { review_note: "   " },
          unfilteredParameters: { review_note: "   " },
        },
      });
      form.dispatchEvent(blankConfigRequestEvent);
      expect(blankConfigRequestEvent.detail.parameters).not.to.have.property("review_note");
      expect(blankConfigRequestEvent.detail.unfilteredParameters).not.to.have.property("review_note");

      // Trim a provided review note before submission.
      reviewNote.value = "  Outside the refund policy window  ";
      const configRequestEvent = new CustomEvent("htmx:configRequest", {
        bubbles: true,
        detail: {
          parameters: { review_note: "  Outside the refund policy window  " },
          unfilteredParameters: { review_note: "  Outside the refund policy window  " },
        },
      });
      form.dispatchEvent(configRequestEvent);
      expect(reviewNote.value).to.equal("Outside the refund policy window");
      expect(configRequestEvent.detail.parameters.review_note).to.equal("Outside the refund policy window");
      expect(configRequestEvent.detail.unfilteredParameters.review_note).to.equal(
        "Outside the refund policy window",
      );

      // Preserve the note after failure and close the modal after success.
      dispatchHtmxAfterRequest(form, { status: 422 });
      expect(modal?.classList.contains("hidden")).to.equal(false);
      expect(reviewNote.value).to.equal("Outside the refund policy window");
      dispatchHtmxAfterRequest(form, { status: 204 });
      expect(modal?.classList.contains("hidden")).to.equal(true);
      expect(document.activeElement).to.equal(document.querySelector("[data-actions-menu] summary"));
    } finally {
      window.htmx = originalHtmx;
    }
  });

  it("handles invitation modal controls after attendee content refreshes", () => {
    // Render invitation controls inside refreshed attendees content.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup()}
      </div>
    `;

    // Set up attendees root.
    const attendeesRoot = document.getElementById("attendees-content");
    dispatchHtmxLoad(attendeesRoot);

    // Click the open attendee invitation modal button.
    document.getElementById("open-attendee-invitation-modal")?.click();

    // Set up initial submit.
    const initialSubmit = document.getElementById("submit-attendee-invitation");
    const initialTicketTypeInput = document.getElementById("attendee-invitation-ticket-type");
    const initialSearchField = document.querySelector("[data-attendee-invitation-search]");
    const initialEmailInput = document.getElementById("attendee-invitation-email");
    initialSearchField.dispatchEvent(
      new CustomEvent("user-search-query-changed", {
        bubbles: true,
        detail: { query: "first" },
      }),
    );

    // Verify handles invitation modal controls after attendee content refreshes.
    expect(initialSubmit.disabled).to.equal(true);
    expect(initialTicketTypeInput.value).to.equal("ticket-1");

    // Dispatch the form event.
    initialSearchField.dispatchEvent(
      new CustomEvent("user-search-query-changed", {
        bubbles: true,
        detail: { query: "first@example.com" },
      }),
    );
    expect(initialEmailInput.value).to.equal("first@example.com");
    expect(initialSubmit.disabled).to.equal(false);

    // Re-render refreshed attendee invitation markup.
    attendeesRoot.innerHTML = attendeeInvitationMarkup();
    dispatchHtmxLoad(attendeesRoot);

    // Click the open attendee invitation modal button.
    document.getElementById("open-attendee-invitation-modal")?.click();

    // Set up refreshed modal.
    const refreshedModal = document.getElementById("attendee-invitation-modal");
    const refreshedSubmit = document.getElementById("submit-attendee-invitation");
    const refreshedSearchField = document.querySelector("[data-attendee-invitation-search]");
    const refreshedEmailInput = document.getElementById("attendee-invitation-email");
    refreshedSearchField.dispatchEvent(
      new CustomEvent("user-search-query-changed", {
        bubbles: true,
        detail: { query: "second@example.com" },
      }),
    );

    // Assert the saved field value.
    expect(refreshedEmailInput.value).to.equal("second@example.com");
    expect(refreshedSubmit.disabled).to.equal(false);

    dispatchHtmxAfterRequest(document.getElementById("attendee-invitation-form"), { status: 201 });

    // Assert the confirmation dialog options.
    expect(env.current.swal.calls[0]).to.include({
      text: "Invitation sent.",
      icon: "success",
    });

    expect(refreshedModal.classList.contains("hidden")).to.equal(true);
  });

  it("reports attendee invitation capacity conflicts and closes the modal", () => {
    // Render and open invitation controls with an email recipient.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup()}
      </div>
    `;
    dispatchHtmxLoad(document.getElementById("attendees-content"));
    document.getElementById("open-attendee-invitation-modal")?.click();
    document.querySelector("[data-attendee-invitation-search]").dispatchEvent(
      new CustomEvent("user-search-query-changed", {
        bubbles: true,
        detail: { query: "invitee@example.com" },
      }),
    );

    // Dispatch a sold-out conflict for the invitation.
    dispatchHtmxAfterRequest(document.getElementById("attendee-invitation-form"), {
      status: 409,
      responseText: JSON.stringify({ conflict: "ticket-type-sold-out" }),
    });

    // Verify the sold-out guidance and reset modal before the list refresh swaps it.
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      text: "This ticket type is sold out. Add seats or cancel a pending offer before allocating another ticket.",
      icon: "error",
    });
    expect(document.getElementById("attendee-invitation-modal").classList.contains("hidden")).to.equal(true);
    expect(document.getElementById("attendee-invitation-email").value).to.equal("");
  });

  it("keeps the attendee invitation modal open after a generic failure", () => {
    // Render and open invitation controls with an email recipient.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup()}
      </div>
    `;
    dispatchHtmxLoad(document.getElementById("attendees-content"));
    document.getElementById("open-attendee-invitation-modal")?.click();
    document.querySelector("[data-attendee-invitation-search]").dispatchEvent(
      new CustomEvent("user-search-query-changed", {
        bubbles: true,
        detail: { query: "invitee@example.com" },
      }),
    );

    // Dispatch a server failure for the invitation.
    dispatchHtmxAfterRequest(document.getElementById("attendee-invitation-form"), { status: 500 });

    // Verify the generic error keeps the recipient for a retry.
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      text: "Something went wrong sending this invitation. Please try again later.",
      icon: "error",
    });
    expect(document.getElementById("attendee-invitation-modal").classList.contains("hidden")).to.equal(false);
    expect(document.getElementById("attendee-invitation-email").value).to.equal("invitee@example.com");
  });

  it("reports attendee reissue invitation responses", () => {
    // Render an expired invitation reissue form in an attendee row menu.
    document.body.innerHTML = `
      <div id="attendees-content">
        <details data-actions-menu open>
          <summary>Attendee actions</summary>
          <form
            data-attendee-reissue-invitation
            data-success-message="Invitation reissued."
            data-error-message="Reissue failed."
          >
            <button type="submit">Reissue invitation</button>
          </form>
        </details>
      </div>
    `;
    initializeAttendeesUi();
    const form = document.querySelector("[data-attendee-reissue-invitation]");

    // Dispatch success, capacity conflict, and unknown conflict responses.
    dispatchHtmxAfterRequest(form, { status: 201 });
    dispatchHtmxAfterRequest(form, {
      status: 409,
      responseText: JSON.stringify({ conflict: "queue-has-priority" }),
    });
    dispatchHtmxAfterRequest(form, {
      status: 409,
      responseText: JSON.stringify({ conflict: "unexpected-conflict" }),
    });

    // Verify each response shows its matching guidance once.
    expect(env.current.swal.calls).to.have.length(3);
    expect(env.current.swal.calls[0]).to.include({ text: "Invitation reissued.", icon: "success" });
    expect(env.current.swal.calls[1]).to.include({
      text: "The remaining seats for this ticket type were offered to people on the waiting list. Add seats to allocate another ticket.",
      icon: "error",
    });
    expect(env.current.swal.calls[2]).to.include({ text: "Reissue failed.", icon: "error" });
  });

  it("requires a ticket type for multi-tier attendee invitations", () => {
    // Render multi-tier invitation controls and initialize the refreshed root.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup({ multipleTiers: true })}
      </div>
    `;
    const attendeesRoot = document.getElementById("attendees-content");
    dispatchHtmxLoad(attendeesRoot);

    // Select an invitation recipient without assigning a ticket.
    attendeesRoot.dispatchEvent(
      new CustomEvent("user-selected", {
        bubbles: true,
        detail: {
          user: {
            user_id: "user-1",
            username: "invitee",
          },
        },
      }),
    );
    const submitButton = document.getElementById("submit-attendee-invitation");
    const ticketTypeInput = document.getElementById("attendee-invitation-ticket-type");
    expect(submitButton.disabled).to.equal(true);

    // Assign a ticket and verify the complete invitation can be submitted.
    ticketTypeInput.value = "ticket-1";
    ticketTypeInput.dispatchEvent(new Event("change", { bubbles: true }));
    expect(submitButton.disabled).to.equal(false);
    expect(
      new FormData(document.getElementById("attendee-invitation-form")).get("event_ticket_type_id"),
    ).to.equal("ticket-1");
  });

  it("explains when a multi-tier invitation has no assignable ticket types", () => {
    // Render multi-tier invitation controls without an eligible ticket option.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup({ hasTicketOption: false, multipleTiers: true })}
      </div>
    `;
    const attendeesRoot = document.getElementById("attendees-content");
    dispatchHtmxLoad(attendeesRoot);

    // Select a recipient and verify the unavailable ticket state stays actionable.
    attendeesRoot.dispatchEvent(
      new CustomEvent("user-selected", {
        bubbles: true,
        detail: { user: { user_id: "user-1", username: "invitee" } },
      }),
    );

    expect(document.getElementById("attendee-invitation-ticket-type").disabled).to.equal(true);
    expect(document.getElementById("submit-attendee-invitation").disabled).to.equal(true);
    expect(
      document.querySelector("[data-attendee-invitation-ticket-empty]").classList.contains("hidden"),
    ).to.equal(false);
  });

  it("explains when the sole invitation ticket type is unavailable", () => {
    // Render the single-tier select with an unavailable admission tier.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup({ singleTierUnavailable: true })}
      </div>
    `;
    const attendeesRoot = document.getElementById("attendees-content");
    dispatchHtmxLoad(attendeesRoot);

    // Select a recipient and verify the shortcut cannot bypass tier availability.
    attendeesRoot.dispatchEvent(
      new CustomEvent("user-selected", {
        bubbles: true,
        detail: { user: { user_id: "user-1", username: "invitee" } },
      }),
    );

    expect(document.getElementById("submit-attendee-invitation").disabled).to.equal(true);
    expect(document.getElementById("attendee-invitation-ticket-type").disabled).to.equal(true);
    expect(
      document.querySelector("[data-attendee-invitation-ticket-empty]").classList.contains("hidden"),
    ).to.equal(false);
  });

  it("treats a disabled sold-out ticket as unavailable for invitations", () => {
    // Render a multi-tier invitation whose only priced tier is unavailable.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup({ multipleTiers: true, ticketOptionDisabled: true })}
      </div>
    `;
    const attendeesRoot = document.getElementById("attendees-content");
    dispatchHtmxLoad(attendeesRoot);

    // The unavailable option cannot satisfy the invitation contract.
    const ticketTypeInput = document.getElementById("attendee-invitation-ticket-type");
    expect(ticketTypeInput.disabled).to.equal(true);
    expect(document.getElementById("submit-attendee-invitation").disabled).to.equal(true);
    expect(
      document.querySelector("[data-attendee-invitation-ticket-empty]").classList.contains("hidden"),
    ).to.equal(false);
  });

  it("enables attendee invitation for a typed email when no user matches", async () => {
    // Mock an empty user search result for the typed email flow.
    fetchMock.setImpl(async () => ({
      ok: true,
      async json() {
        return [];
      },
    }));

    // Mount the DOM fixture.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup()}
      </div>
    `;

    // Set up attendees root.
    const attendeesRoot = document.getElementById("attendees-content");
    dispatchHtmxLoad(attendeesRoot);

    // Click the open attendee invitation modal button.
    document.getElementById("open-attendee-invitation-modal")?.click();

    // Set up search field.
    const searchField = document.querySelector("[data-attendee-invitation-search]");
    await searchField.updateComplete;
    searchField.searchDelay = 0;

    // Set up search input.
    const searchInput = searchField.querySelector("[data-user-search-input]");
    const userInput = document.getElementById("attendee-invitation-user-id");
    const emailInput = document.getElementById("attendee-invitation-email");
    const submitButton = document.getElementById("submit-attendee-invitation");

    // Answer the required form question.
    searchInput.value = "invitee+test3@example.com";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    await searchField.updateComplete;

    // Verify enables attendee invitation for a typed email when no user matches.
    expect(emailInput.value).to.equal("invitee+test3@example.com");
    expect(userInput.disabled).to.equal(true);
    expect(emailInput.disabled).to.equal(false);
    expect(searchField.textContent).to.contain("invitee+test3@example.com");
    expect(searchField.textContent).to.contain("Invite by email");
    expect(searchField.textContent).not.to.contain("No users found");
    expect(submitButton.disabled).to.equal(false);

    // Click Invite by email invitee+test3@example.com.
    searchField.querySelector("button[aria-label='Invite by email invitee+test3@example.com']")?.click();
    await waitForMicrotask();

    // Set up selected user.
    const selectedUser = document.getElementById("attendee-invitation-selected-user");

    // Assert the saved field value.
    expect(emailInput.value).to.equal("invitee+test3@example.com");
    expect(userInput.disabled).to.equal(true);
    expect(emailInput.disabled).to.equal(false);
    expect(new FormData(document.getElementById("attendee-invitation-form")).has("user_id")).to.equal(false);
    expect(new FormData(document.getElementById("attendee-invitation-form")).get("email")).to.equal(
      "invitee+test3@example.com",
    );
    expect(searchField.textContent).not.to.contain("Invite by email");
    expect(selectedUser.textContent).to.contain("invitee+test3@example.com");
    expect(selectedUser.querySelector(".icon-email")).to.exist;
    expect(selectedUser.querySelector(".size-\\[24px\\].rounded-full .icon-email")).to.exist;
    expect(submitButton.disabled).to.equal(false);
  });

  it("renders selected invitation users with the shared user pill style", () => {
    // Render invitation controls before dispatching a user selection.
    document.body.innerHTML = `
      <div id="attendees-content">
        ${attendeeInvitationMarkup()}
      </div>
    `;

    // Set up attendees root.
    const attendeesRoot = document.getElementById("attendees-content");
    dispatchHtmxLoad(attendeesRoot);

    // Dispatch the form event.
    attendeesRoot.dispatchEvent(
      new CustomEvent("user-selected", {
        bubbles: true,
        detail: {
          user: {
            user_id: "user-1",
            username: "e2e-admin-one",
            name: "E2E Admin One",
            photo_url: "/static/images/e2e/admin.png",
          },
        },
      }),
    );

    // Set up selected user.
    const selectedUser = document.getElementById("attendee-invitation-selected-user");
    const userInput = document.getElementById("attendee-invitation-user-id");
    const emailInput = document.getElementById("attendee-invitation-email");
    const submitButton = document.getElementById("submit-attendee-invitation");
    const pill = selectedUser.querySelector(".inline-flex.rounded-full");

    // Verify renders selected invitation users with the shared user pill style.
    expect(userInput.value).to.equal("user-1");
    expect(userInput.disabled).to.equal(false);
    expect(emailInput.disabled).to.equal(true);
    expect(new FormData(document.getElementById("attendee-invitation-form")).get("user_id")).to.equal(
      "user-1",
    );
    expect(new FormData(document.getElementById("attendee-invitation-form")).has("email")).to.equal(false);
    expect(pill).to.exist;
    expect(selectedUser.textContent).to.contain("E2E Admin One");
    expect(selectedUser.textContent).not.to.contain("Selected:");
    expect(pill.querySelector("logo-image")).to.exist;
    expect(pill.querySelector("[data-attendee-invitation-clear-user]")).to.exist;
    expect(submitButton.disabled).to.equal(false);

    // Click the pill.
    pill.querySelector("[data-attendee-invitation-clear-user]")?.click();

    // Assert the saved field value.
    expect(userInput.value).to.equal("");
    expect(userInput.disabled).to.equal(true);
    expect(emailInput.disabled).to.equal(true);
    expect(selectedUser.children).to.have.length(0);
    expect(submitButton.disabled).to.equal(true);
  });

  it("keeps the check-in toggle disabled after a successful check-in", async () => {
    // Render the DOM fixture for keeping the check-in toggle disabled.
    document.body.innerHTML = `
      <div id="attendees-content">
        <label class="cursor-pointer">
          <input
            type="checkbox"
            class="check-in-toggle"
            data-url="/dashboard/group/attendees/check-in/7"
          />
        </label>
      </div>
    `;

    // Verify keeps the check-in toggle disabled.
    initializeAttendeesUi();

    // Keep a reference to the check in toggle element.
    const checkbox = document.querySelector(".check-in-toggle");
    const label = checkbox.closest("label");
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    await waitForMicrotask();

    // Verify keeps the check-in toggle disabled after a successful check-in.
    expect(fetchMock.calls).to.have.length(1);
    const [url, options] = fetchMock.calls[0];
    expect(url).to.equal("/dashboard/group/attendees/check-in/7");
    expect(options.credentials).to.equal("same-origin");
    expect(options.headers.get("X-OCG-Fetch")).to.equal("true");
    expect(options.method).to.equal("POST");
    expect(checkbox.disabled).to.equal(true);
    expect(label.classList.contains("cursor-not-allowed")).to.equal(true);
    expect(label.classList.contains("cursor-pointer")).to.equal(false);
    expect(env.current.swal.calls).to.have.length(0);
  });

  it("reverts the check-in toggle and shows an error when the request fails", async () => {
    // Configure browser state before testing the failed check-in path.
    fetchMock.setImpl(async () => ({ ok: false, status: 500 }));

    // Render the DOM fixture for reverts the check-in toggle and shows an error.
    document.body.innerHTML = `
      <div id="attendees-content">
        <label class="cursor-pointer">
          <input
            type="checkbox"
            class="check-in-toggle"
            data-url="/dashboard/group/attendees/check-in/8"
          />
        </label>
      </div>
    `;

    // Failed check-in reverts the toggle and shows an error.
    initializeAttendeesUi();

    // Keep a reference to the check in toggle element.
    const checkbox = document.querySelector(".check-in-toggle");
    const label = checkbox.closest("label");
    checkbox.checked = true;
    checkbox.dispatchEvent(new Event("change", { bubbles: true }));
    await waitForMicrotask();

    // A failed request reverts the check-in toggle and shows an error.
    expect(checkbox.checked).to.equal(false);
    expect(checkbox.disabled).to.equal(false);
    expect(label.classList.contains("cursor-pointer")).to.equal(true);
    expect(label.classList.contains("cursor-not-allowed")).to.equal(false);
    expect(env.current.swal.calls).to.have.length(1);
    expect(env.current.swal.calls[0]).to.include({
      text: "Failed to check in attendee. Please try again.",
      icon: "error",
    });
  });

  it("shows empty-ticket guidance and disables invitation submit when no ticket select is rendered", () => {
    document.body.innerHTML = `
      <div id="attendees-content">
        <button id="open-attendee-invitation-modal" type="button">Invite</button>
        <div id="attendee-invitation-modal" class="hidden"></div>
        <button id="close-attendee-invitation-modal" type="button">Close</button>
        <button id="cancel-attendee-invitation" type="button">Cancel</button>
        <div id="overlay-attendee-invitation-modal"></div>
        <form id="attendee-invitation-form">
          <div id="attendee-invitation-search"></div>
          <p data-attendee-invitation-ticket-empty class="hidden">
            No ticket types are configured for this event yet.
          </p>
          <button id="submit-attendee-invitation" type="submit">Send invitation</button>
        </form>
      </div>
    `;

    initializeAttendeesUi();
    document.getElementById("open-attendee-invitation-modal").click();

    const emptyNotice = document.querySelector("[data-attendee-invitation-ticket-empty]");
    const submitButton = document.getElementById("submit-attendee-invitation");
    expect(emptyNotice.classList.contains("hidden")).to.equal(false);
    expect(submitButton.disabled).to.equal(true);
  });
});
