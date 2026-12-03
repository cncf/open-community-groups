import { expect } from "@open-wc/testing";

import "/static/js/dashboard/event/sessions/section.js";
import { mockSwal } from "/tests/unit/test-utils/globals.js";
import {
  mountLitComponent,
  useMountedElementsCleanup,
} from "/tests/unit/test-utils/lit.js";

describe("session-form-modal", () => {
  useMountedElementsCleanup("session-form-modal");

  it("opens for a new session and dispatches the saved session payload", async () => {
    // Render the session form modal fixture.
    const element = await mountLitComponent("session-form-modal", {
      sessionKinds: [{ session_kind_id: "talk", display_name: "Talk" }],
      descriptionMaxLength: 1000,
      locationMaxLength: 120,
      sessionNameMaxLength: 140,
    });
    const savedEvents = [];
    element.addEventListener("session-saved", (event) => savedEvents.push(event.detail));

    // Open the modal and simulate the child session-item data callback.
    element.open(null, "2025-05-10");
    await element.updateComplete;
    element._onDataChange({
      ...element._session,
      kind: "talk",
      name: "Opening session",
      starts_at: "2025-05-10T09:00",
    });
    await element.updateComplete;
    element._onSave();

    // The modal emits the new session payload and closes.
    expect(savedEvents).to.have.length(1);
    expect(savedEvents[0].isNew).to.equal(true);
    expect(savedEvents[0].session).to.include({
      kind: "talk",
      name: "Opening session",
      starts_at: "2025-05-10T09:00",
    });
    expect(element._isOpen).to.equal(false);
  });

  it("closes with Escape and releases the body scroll lock", async () => {
    // Render the session form modal fixture.
    const trigger = document.createElement("button");
    trigger.textContent = "Add session";
    document.body.append(trigger);
    trigger.focus();
    const element = await mountLitComponent("session-form-modal");

    // Open the modal before dispatching Escape.
    element.open({ id: 7, name: "Panel", starts_at: "2025-05-10T10:00" });
    await element.updateComplete;
    expect(document.body.dataset.modalOpenCount).to.equal("1");
    expect(document.activeElement).to.equal(element.querySelector('input[data-name="name"]'));

    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await element.updateComplete;

    // Escape closes the modal and clears the shared body scroll lock.
    expect(element._isOpen).to.equal(false);
    expect(document.body.dataset.modalOpenCount).to.equal("0");
    expect(document.activeElement).to.equal(trigger);
  });

  it("renders without max length props", async () => {
    // Render the session form modal without optional max length properties.
    const element = await mountLitComponent("session-form-modal", {
      sessionKinds: [{ session_kind_id: "talk", display_name: "Talk" }],
    });

    // Open the modal to render the child session item.
    element.open(null, "2025-05-10");
    await element.updateComplete;
    const sessionItem = element.querySelector("session-item");
    await sessionItem.updateComplete;

    // Missing max length properties omit maxlength instead of setting a negative value.
    expect(
      sessionItem.querySelector('input[data-name="name"]').hasAttribute("maxlength"),
    ).to.equal(false);
    expect(
      sessionItem
        .querySelector('input[data-name="location"]')
        .hasAttribute("maxlength"),
    ).to.equal(false);

    // Visible form labels are associated with their controls.
    const nameLabel = sessionItem.querySelector('label[for="session-0-name"]');
    const kindLabel = sessionItem.querySelector('label[for="session-0-kind"]');
    const startLabel = sessionItem.querySelector('label[for="session-0-starts-at"]');
    const descriptionLabel = sessionItem.querySelector('label[for="session-0-description"]');
    await sessionItem.querySelector("markdown-editor")?.updateComplete;

    expect(nameLabel?.control).to.equal(sessionItem.querySelector("#session-0-name"));
    expect(kindLabel?.control).to.equal(sessionItem.querySelector("#session-0-kind"));
    expect(startLabel?.control).to.equal(sessionItem.querySelector("#session-0-starts-at"));
    expect(descriptionLabel?.control).to.equal(sessionItem.querySelector("#session-0-description"));
  });

  it("passes past-event state to automatic session meeting details", async () => {
    // Render the session form modal fixture for a past event.
    const element = await mountLitComponent("session-form-modal", {
      eventPast: true,
      meetingsEnabled: true,
      sessionKinds: [{ session_kind_id: "talk", display_name: "Talk" }],
    });

    // Open a virtual session so the online meeting editor is rendered.
    element.open({
      id: 7,
      kind: "virtual",
      name: "Past session",
      starts_at: "2025-05-10T10:00",
    });
    await element.updateComplete;
    const sessionItem = element.querySelector("session-item");
    await sessionItem.updateComplete;
    const onlineEventDetails = sessionItem.querySelector("online-event-details");
    await onlineEventDetails.updateComplete;

    // Session meeting details inherit the parent event's past-event rule.
    expect(sessionItem.eventPast).to.equal(true);
    expect(onlineEventDetails.eventPast).to.equal(true);
  });

  it("keeps the modal open when an automatic session meeting exceeds the duration limit", async () => {
    // Create the capacity fixture and mock alerts used by meeting validation.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "50";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Render the session form modal with an automatic session meeting over 720 minutes.
      const element = await mountLitComponent("session-form-modal", {
        meetingMaxParticipants: { zoom: 100 },
        meetingsEnabled: true,
        sessionKinds: [{ session_kind_id: "virtual", display_name: "Virtual" }],
      });
      const savedEvents = [];
      element.addEventListener("session-saved", (event) => savedEvents.push(event.detail));
      element.open({
        id: 7,
        ends_at: "2030-05-10T22:01",
        kind: "virtual",
        meeting_provider_id: "zoom",
        meeting_requested: true,
        name: "Marathon session",
        starts_at: "2030-05-10T10:00",
      });
      await element.updateComplete;
      const sessionItem = element.querySelector("session-item");
      await sessionItem.updateComplete;
      await sessionItem.querySelector("online-event-details").updateComplete;

      // Try to save the session.
      element._onSave();
      await element.updateComplete;

      // The invalid session stays in the open modal and the limit is reported.
      expect(savedEvents).to.have.length(0);
      expect(element._isOpen).to.equal(true);
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0].text).to.include("between 5 and 720 minutes");

      // The end time is focused so the alert returns focus to it when closed.
      expect(document.activeElement).to.equal(sessionItem.querySelector("#session-0-ends-at"));
    } finally {
      swal.restore();
      capacity.remove();
    }
  });

  it("saves an automatic session meeting within the duration limit", async () => {
    // Create the capacity fixture and mock alerts used by meeting validation.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "50";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Render the session form modal with an automatic session meeting of 720 minutes.
      const element = await mountLitComponent("session-form-modal", {
        meetingMaxParticipants: { zoom: 100 },
        meetingsEnabled: true,
        sessionKinds: [{ session_kind_id: "virtual", display_name: "Virtual" }],
      });
      const savedEvents = [];
      element.addEventListener("session-saved", (event) => savedEvents.push(event.detail));
      element.open({
        id: 7,
        ends_at: "2030-05-10T22:00",
        kind: "virtual",
        meeting_provider_id: "zoom",
        meeting_requested: true,
        name: "Full day session",
        starts_at: "2030-05-10T10:00",
      });
      await element.updateComplete;
      const sessionItem = element.querySelector("session-item");
      await sessionItem.updateComplete;
      await sessionItem.querySelector("online-event-details").updateComplete;

      // Save the session.
      element._onSave();
      await element.updateComplete;

      // The valid session keeps its automatic meeting and closes the modal.
      expect(swal.calls).to.have.length(0);
      expect(savedEvents).to.have.length(1);
      expect(savedEvents[0].session).to.include({
        meeting_provider_id: "zoom",
        meeting_requested: true,
      });
      expect(element._isOpen).to.equal(false);
    } finally {
      swal.restore();
      capacity.remove();
    }
  });

  it("measures automatic session meeting durations in the event timezone", async () => {
    // Create the capacity and event timezone fixtures read by meeting validation.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "50";
    const timezone = document.createElement("input");
    timezone.name = "timezone";
    timezone.value = "America/New_York";
    document.body.append(capacity, timezone);
    const swal = mockSwal();

    try {
      // Render a 720-minute session spanning the New York spring-forward change.
      const element = await mountLitComponent("session-form-modal", {
        meetingMaxParticipants: { zoom: 100 },
        meetingsEnabled: true,
        sessionKinds: [{ session_kind_id: "virtual", display_name: "Virtual" }],
      });
      const savedEvents = [];
      element.addEventListener("session-saved", (event) => savedEvents.push(event.detail));
      element.open({
        id: 7,
        ends_at: "2030-03-10T07:00",
        kind: "virtual",
        meeting_provider_id: "zoom",
        meeting_requested: true,
        name: "Overnight session",
        starts_at: "2030-03-09T18:00",
      });
      await element.updateComplete;
      const sessionItem = element.querySelector("session-item");
      await sessionItem.updateComplete;
      await sessionItem.querySelector("online-event-details").updateComplete;

      // Save the session.
      element._onSave();
      await element.updateComplete;

      // The 13-hour wall-clock span is accepted as 720 minutes in the event timezone.
      expect(swal.calls).to.have.length(0);
      expect(savedEvents).to.have.length(1);
      expect(element._isOpen).to.equal(false);
    } finally {
      swal.restore();
      capacity.remove();
      timezone.remove();
    }
  });

  it("saves a synced automatic session meeting when event capacity exceeds the meeting limit", async () => {
    // Create a capacity fixture above the meeting participant limit.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "200";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Render a session whose automatic meeting is already synced (with join URL and no password).
      const element = await mountLitComponent("session-form-modal", {
        meetingMaxParticipants: { zoom: 100 },
        meetingsEnabled: true,
        sessionKinds: [{ session_kind_id: "virtual", display_name: "Virtual" }],
      });
      const savedEvents = [];
      element.addEventListener("session-saved", (event) => savedEvents.push(event.detail));
      element.open({
        id: 7,
        ends_at: "2030-05-10T11:00",
        kind: "virtual",
        meeting_in_sync: true,
        meeting_join_url: "https://zoom.us/j/synced-session",
        meeting_provider_id: "zoom",
        meeting_requested: true,
        name: "Synced session",
        starts_at: "2030-05-10T10:00",
      });
      await element.updateComplete;
      const sessionItem = element.querySelector("session-item");
      await sessionItem.updateComplete;
      await sessionItem.querySelector("online-event-details").updateComplete;

      // Save the session.
      element._onSave();
      await element.updateComplete;

      // The synced meeting is kept without applying new-meeting capacity rules.
      expect(swal.calls).to.have.length(0);
      expect(savedEvents).to.have.length(1);
      expect(savedEvents[0].session).to.include({
        meeting_provider_id: "zoom",
        meeting_requested: true,
      });
      expect(element._isOpen).to.equal(false);
    } finally {
      swal.restore();
      capacity.remove();
    }
  });

  it("preserves a synced session's provider join URL across modal save and reopen", async () => {
    // Open a synced passwordless automatic session, save edits, and reopen it before parent event save.
    const swal = mockSwal();

    try {
      const element = await mountLitComponent("session-form-modal", {
        meetingMaxParticipants: { zoom: 100 },
        meetingsEnabled: true,
        sessionKinds: [{ session_kind_id: "virtual", display_name: "Virtual" }],
      });
      const savedEvents = [];
      element.addEventListener("session-saved", (event) => savedEvents.push(event.detail));
      element.open({
        id: 8,
        ends_at: "2030-05-10T11:00",
        kind: "virtual",
        meeting_in_sync: true,
        meeting_join_url: "https://zoom.us/j/synced-session",
        meeting_provider_id: "zoom",
        meeting_requested: true,
        name: "Synced session",
        starts_at: "2030-05-10T10:00",
      });
      await element.updateComplete;
      const sessionItem = element.querySelector("session-item");
      await sessionItem.updateComplete;
      await sessionItem.querySelector("online-event-details").updateComplete;

      element._onSave();
      await element.updateComplete;

      // Reopening the session retains the provider join URL so switching to manual still warns.
      expect(savedEvents[0].session.meeting_join_url).to.equal("https://zoom.us/j/synced-session");
      swal.setNextResult({ isConfirmed: false });
      element.open(savedEvents[0].session);
      await element.updateComplete;
      const reopenedItem = element.querySelector("session-item");
      await reopenedItem.updateComplete;
      const reopenedDetails = reopenedItem.querySelector("online-event-details");
      await reopenedDetails.updateComplete;
      await reopenedDetails._handleModeChange({
        preventDefault() {},
        target: { value: "manual" },
      });

      expect(reopenedDetails._mode).to.equal("automatic");
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "warning",
        text: "Switching to manual mode will delete the automatically created meeting. This action cannot be undone. Do you want to continue?",
      });
    } finally {
      swal.restore();
    }
  });

  describe("labels", () => {
    const labels = [
      { color: "#bfdbfe", event_label_id: "label-1", name: "Backend" },
      { color: "#fecaca", event_label_id: "label-2", name: "Frontend" },
    ];
    const approvedSubmissions = [
      {
        cfs_submission_id: "sub-1",
        label_ids: ["label-1", "deleted-label"],
        speaker_name: "Ada",
        title: "Scaling APIs",
      },
      { cfs_submission_id: "sub-2", speaker_name: "Grace", title: "Compilers" },
    ];

    /** Opens the modal and returns its rendered parts. */
    const openModal = async (session = null) => {
      const modal = await mountLitComponent("session-form-modal", {
        approvedSubmissions,
        labelMaxSelected: 10,
        labels,
        sessionKinds: [{ session_kind_id: "talk", display_name: "Talk" }],
      });
      modal.open(session, "2025-05-10");
      await modal.updateComplete;
      const item = modal.querySelector("session-item");
      await item.updateComplete;
      const selector = item.querySelector("label-selector");
      await selector.updateComplete;
      return { item, modal, selector };
    };

    /** Waits until the modal, item, and selector finish pending updates. */
    const settle = async ({ item, modal, selector }) => {
      for (let round = 0; round < 4; round += 1) {
        await modal.updateComplete;
        await item.updateComplete;
        await selector.updateComplete;
      }
    };

    /** Links the session to an approved submission through the form controls. */
    const linkSubmission = async (parts, submissionId) => {
      const cfsModeInput = parts.item.querySelector('input[type="radio"][value="cfs"]');
      if (!cfsModeInput.checked) {
        cfsModeInput.click();
        await settle(parts);
      }
      const select = parts.item.querySelector("#session-0-cfs-submission");
      select.value = submissionId;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      await settle(parts);
    };

    it("prefills labels from linked submissions with label ids", async () => {
      // Open a new session and link a submission with label ids.
      const parts = await openModal();
      await linkSubmission(parts, "sub-1");

      // Only labels that still exist are pre-filled.
      expect(parts.modal._session.label_ids).to.deep.equal(["label-1"]);
      expect(parts.selector.selected).to.deep.equal(["label-1"]);
      expect(parts.selector.maxSelected).to.equal(10);

      // Linking a submission without label ids leaves labels unset for the server.
      await linkSubmission(parts, "sub-2");
      expect(parts.modal._session).to.not.have.property("label_ids");
      expect(parts.selector.selected).to.deep.equal([]);
    });

    it("closes the labels list after each pick", async () => {
      // Open a new session and the labels list.
      const parts = await openModal();
      const input = parts.selector.querySelector('input[role="combobox"]');
      input.dispatchEvent(new FocusEvent("focus"));
      await settle(parts);
      expect(parts.selector._combobox.isOpen).to.equal(true);

      // Pick a label.
      parts.selector.querySelector('[role="option"]').click();
      await settle(parts);

      // Verify the label is selected and the list is closed.
      expect(parts.selector.closeOnSelect).to.equal(true);
      expect(parts.selector.selected).to.have.length(1);
      expect(parts.selector._combobox.isOpen).to.equal(false);
    });

    it("keeps label edits after linking and when switching mode", async () => {
      // Link a submission, then edit the pre-filled labels.
      const parts = await openModal();
      await linkSubmission(parts, "sub-1");
      await parts.selector._toggleSelection("label-2");
      await settle(parts);

      // The organizer edit is kept in the session.
      expect(parts.modal._session.label_ids).to.deep.equal(["label-1", "label-2"]);

      // Switching back to manual mode keeps the labels.
      parts.item.querySelector('input[type="radio"][value="manual"]').click();
      await settle(parts);
      expect(parts.modal._session.cfs_submission_id).to.equal("");
      expect(parts.modal._session.label_ids).to.deep.equal(["label-1", "label-2"]);
    });

    it("does not copy submission labels again when reopening a linked session", async () => {
      // Reopen a session linked to a submission whose labels were edited.
      const parts = await openModal({
        cfs_submission_id: "sub-1",
        id: 3,
        label_ids: ["label-2"],
        name: "Scaling APIs",
        starts_at: "2025-05-10T09:00",
      });

      // The saved selection is shown as is.
      expect(parts.item.data.label_ids).to.deep.equal(["label-2"]);
      expect(parts.selector.selected).to.deep.equal(["label-2"]);
    });

    it("keeps assigned labels while their name is blank and settles selector updates", async () => {
      // Open a session with two labels and track selector and data updates.
      const parts = await openModal({
        id: 3,
        label_ids: ["label-1", "label-2"],
        name: "Scaling APIs",
        starts_at: "2025-05-10T09:00",
      });
      const receivedSelections = [];
      const originalWillUpdate = parts.selector.willUpdate.bind(parts.selector);
      parts.selector.willUpdate = (changedProperties) => {
        if (changedProperties.has("selected")) {
          receivedSelections.push({
            available: (parts.selector.labels || []).map((label) => String(label.event_label_id)),
            selected: [...parts.selector.selected],
          });
        }
        originalWillUpdate(changedProperties);
      };
      let changeEvents = 0;
      parts.selector.addEventListener("change", () => {
        changeEvents += 1;
      });
      const dataChanges = [];
      const originalOnDataChange = parts.modal._onDataChange;
      parts.modal._onDataChange = (data) => {
        dataChanges.push([...(data.label_ids || [])]);
        originalOnDataChange(data);
      };
      parts.modal.requestUpdate();
      await settle(parts);

      // Blank the second label name, then restore it.
      parts.modal.labels = [labels[0]];
      await settle(parts);
      expect(parts.selector.selected).to.deep.equal(["label-1"]);
      expect(parts.item.data.label_ids).to.deep.equal(["label-1", "label-2"]);
      parts.modal.labels = [...labels];
      await settle(parts);

      // The selection is restored without any change event or data update.
      expect(parts.selector.selected).to.deep.equal(["label-1", "label-2"]);
      expect(changeEvents).to.equal(0);
      expect(dataChanges).to.deep.equal([]);

      // Deselect a label while the other one is blank.
      parts.modal.labels = [labels[0]];
      await settle(parts);
      await parts.selector._toggleSelection("label-1");
      await settle(parts);

      // One real change produces one data update that keeps the blank label.
      expect(changeEvents).to.equal(1);
      expect(dataChanges).to.deep.equal([["label-2"]]);
      expect(parts.modal._session.label_ids).to.deep.equal(["label-2"]);

      // Restoring the label shows it selected without further updates.
      parts.modal.labels = [...labels];
      await settle(parts);
      expect(parts.selector.selected).to.deep.equal(["label-2"]);
      expect(changeEvents).to.equal(1);
      expect(dataChanges).to.have.length(1);

      // The selector only ever received ids it had options for.
      expect(receivedSelections.length).to.be.greaterThan(0);
      receivedSelections.forEach(({ available, selected }) => {
        selected.forEach((id) => expect(available).to.include(id));
      });
    });

    it("hides the labels field when the event has no named labels", async () => {
      // Open the modal for an event with only blank labels.
      const modal = await mountLitComponent("session-form-modal", {
        labels: [{ color: "#bfdbfe", event_label_id: "label-1", name: " " }],
        sessionKinds: [{ session_kind_id: "talk", display_name: "Talk" }],
      });
      modal.open(null, "2025-05-10");
      await modal.updateComplete;
      const item = modal.querySelector("session-item");
      await item.updateComplete;

      // Verify no labels selector or heading is rendered.
      expect(item.querySelector("label-selector")).to.equal(null);
      expect(item.querySelector("#session-0-labels-title")).to.equal(null);
    });

    it("closes the labels dropdown before the modal on Escape", async () => {
      // Open the modal and the labels dropdown.
      const parts = await openModal();
      const input = parts.selector.querySelector('input[role="combobox"]');
      input.dispatchEvent(new FocusEvent("focus"));
      await settle(parts);
      expect(input.getAttribute("aria-expanded")).to.equal("true");

      // Press Escape inside the dropdown.
      input.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
      );
      await settle(parts);

      // Verify only the dropdown closes.
      expect(input.getAttribute("aria-expanded")).to.equal("false");
      expect(parts.modal._isOpen).to.equal(true);

      // Press Escape again with the dropdown closed.
      input.dispatchEvent(
        new KeyboardEvent("keydown", { bubbles: true, cancelable: true, key: "Escape" }),
      );
      await parts.modal.updateComplete;

      // Verify the second Escape closes the modal.
      expect(parts.modal._isOpen).to.equal(false);
    });
  });
});
