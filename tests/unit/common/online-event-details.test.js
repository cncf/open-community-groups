import { expect } from "@open-wc/testing";

import "/static/js/common/online-event-details.js";
import { mockSwal } from "/tests/unit/test-utils/globals.js";
import {
  mountLitComponent,
  mountLitComponentWithAttributes,
  useMountedElementsCleanup,
} from "/tests/unit/test-utils/lit.js";

describe("online-event-details", () => {
  useMountedElementsCleanup("online-event-details");

  it("returns manual meeting data and resets back to manual defaults", async () => {
    // Render the online-event-details fixture.
    const element = await mountLitComponent("online-event-details", {
      meetingJoinInstructions: " Bring your ticket confirmation. ",
      meetingJoinUrl: " https://example.com/join ",
      meetingRecordingUrl: " https://example.com/recording ",
    });

    // Manual meeting data is trimmed before submission.
    expect(element.getMeetingData()).to.deep.equal({
      meeting_join_instructions: "Bring your ticket confirmation.",
      meeting_join_url: "https://example.com/join",
      meeting_recording_published: false,
      meeting_recording_requested: true,
      meeting_recording_url: "https://example.com/recording",
      meeting_requested: false,
      meeting_provider_id: "",
    });

    // Reset the fixture state.
    element.reset();

    // Resetting returns the component to empty manual defaults.
    expect(element._mode).to.equal("manual");
    expect(element._joinInstructions).to.equal("");
    expect(element._joinUrl).to.equal("");
    expect(element._recordingPublished).to.equal(false);
    expect(element._recordingUrl).to.equal("");
  });

  it("honors a server-rendered false recording request attribute", async () => {
    // Render the component fixture.
    const element = await mountLitComponentWithAttributes("online-event-details", {
      attributes: {
        "meeting-recording-requested": "false",
      },
    });

    // The false attribute value is preserved in submitted data.
    expect(element.getMeetingData()).to.include({
      meeting_recording_requested: false,
    });
  });

  it("renders the shared rollover on selectable meeting mode cards", async () => {
    // Create the capacity fixture required by automatic meeting validation.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "75";
    document.body.append(capacity);

    // Render the default manual meeting mode.
    const element = await mountLitComponent("online-event-details", {
      endsAt: "2030-05-10T12:00",
      meetingMaxParticipants: { zoom: 100 },
      startsAt: "2030-05-10T10:00",
    });
    const automaticModeInput = element.renderRoot.querySelector('input[type="radio"][value="automatic"]');
    const automaticModeCard = automaticModeInput.nextElementSibling;

    // The unselected selectable card uses the shared border and shadow rollover.
    expect(automaticModeInput.disabled).to.equal(false);
    expect(automaticModeCard.classList.contains("hover:border-primary-edge-soft")).to.equal(true);
    expect(automaticModeCard.classList.contains("hover:shadow-sm")).to.equal(true);
  });

  it("submits recording visibility and explains the public target", async () => {
    // Save browser globals before mocking clipboard and window open.
    const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    const originalOpen = window.open;
    const clipboardCalls = [];
    const openCalls = [];
    const swal = mockSwal();

    // Mock the browser API.
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (value) => {
          clipboardCalls.push(value);
        },
      },
    });
    window.open = (...args) => {
      openCalls.push(args);
    };

    // Render the component fixture.
    const element = await mountLitComponentWithAttributes("online-event-details", {
      attributes: {
        "meeting-recording-published": "false",
        "meeting-recording-raw-urls": JSON.stringify([
          "https://zoom.us/rec/share/raw-main",
          "https://zoom.us/rec/share/raw-late",
        ]),
      },
    });

    // Execute the async scenario and restore mocked globals afterward.
    try {
      // Recording metadata starts unpublished with both raw URLs visible.
      expect(element.getMeetingData()).to.include({
        meeting_recording_published: false,
      });
      expect(
        [...element.renderRoot.querySelectorAll('input[readonly][type="url"]')].map((input) => input.value),
      ).to.deep.equal(["https://zoom.us/rec/share/raw-main", "https://zoom.us/rec/share/raw-late"]);
      expect(
        [...element.renderRoot.querySelectorAll("label.form-label")]
          .map((label) => label.textContent.trim())
          .filter((label) => label.includes("Original provider")),
      ).to.deep.equal(["Original provider recordings"]);
      expect(element.textContent).to.include(
        "Controls whether public visitors can see the final public recording URL.",
      );
      expect(element.textContent).to.include(
        "Zoom can send multiple raw recordings when participants join before or after the main meeting.",
      );

      // List the fixture values.
      const copyButtons = [...element.renderRoot.querySelectorAll("[data-raw-recording-copy]")];
      const openButtons = [...element.renderRoot.querySelectorAll("[data-raw-recording-open]")];

      // Copy and open controls are rendered for each raw recording URL.
      expect(copyButtons).to.have.length(2);
      expect(openButtons).to.have.length(2);

      // Click one copy button and one open button.
      copyButtons[0].click();
      openButtons[1].click();
      await new Promise((resolve) => setTimeout(resolve, 0));

      // Copying and opening use the selected raw recording URLs.
      expect(clipboardCalls).to.deep.equal(["https://zoom.us/rec/share/raw-main"]);
      expect(openCalls).to.deep.equal([
        ["https://zoom.us/rec/share/raw-late", "_blank", "noopener,noreferrer"],
      ]);
      expect(swal.calls[0]).to.include({
        text: "Recording URL copied to clipboard.",
        icon: "info",
      });

      // Let the component finish rendering.
      element._handleRecordingPublishedChange({ target: { checked: true } });
      await element.updateComplete;

      // Publishing the recording updates submitted data and keeps helper copy.
      expect(element.getMeetingData()).to.include({
        meeting_recording_published: true,
      });
      expect(element.textContent).to.include(
        "Controls whether public visitors can see the final public recording URL.",
      );
    } finally {
      swal.restore();
      window.open = originalOpen;

      // Handle the conditional test branch.
      if (originalClipboardDescriptor) {
        Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
      } else {
        delete navigator.clipboard;
      }
    }
  });

  it("shows a ticket seat warning when automatic meeting capacity is exceeded", async () => {
    // Create the ticket capacity fixture.
    const ticketTypesEditor = document.createElement("div");
    ticketTypesEditor.id = "ticket-types-ui";
    ticketTypesEditor.getConfiguredSeatTotal = () => 150;
    document.body.append(ticketTypesEditor);

    // Render the online-event-details fixture.
    const element = await mountLitComponent("online-event-details", {
      meetingMaxParticipants: { zoom: 100 },
    });

    // Set automatic meeting data and validate capacity.
    element._mode = "automatic";
    element._createMeeting = true;
    element._providerId = "zoom";
    element._checkMeetingCapacity();

    // The provider capacity warning is shown for the oversized event.
    expect(element._capacityWarning).to.include("Total ticket seats (150) exceed");
  });

  it("uses aggregate ticket capacity for automatic meeting availability", async () => {
    // Provide the ticket editor capacity used by the event form.
    let configuredSeatTotal = 75;
    const ticketTypesEditor = document.createElement("div");
    ticketTypesEditor.id = "ticket-types-ui";
    ticketTypesEditor.getConfiguredSeatTotal = () => configuredSeatTotal;
    document.body.append(ticketTypesEditor);

    // Render a valid automatic meeting without the removed capacity input.
    const element = await mountLitComponent("online-event-details", {
      endsAt: "2030-05-10T12:00",
      kind: "virtual",
      meetingMaxParticipants: { zoom: 100 },
      startsAt: "2030-05-10T10:00",
    });
    const automaticModeInput = element.renderRoot.querySelector('input[type="radio"][value="automatic"]');
    expect(automaticModeInput.disabled).to.equal(false);
    expect(element.textContent).not.to.include(
      "Automatic meeting capacity is based on total seats across all ticket types.",
    );

    // Recalculate the warning whenever ticket capacity changes.
    element._mode = "automatic";
    element._createMeeting = true;
    element._providerId = "zoom";
    configuredSeatTotal = 150;
    ticketTypesEditor.dispatchEvent(
      new CustomEvent("ticket-types-changed", {
        bubbles: true,
        composed: true,
      }),
    );
    await element.updateComplete;

    expect(element._capacityWarning).to.include("Total ticket seats (150) exceed");
    expect(element.textContent).to.include("Total ticket seats (150) exceed the meeting limit (100).");
    expect(element.textContent).to.include(
      "Automatic meeting capacity is based on total seats across all ticket types.",
    );
  });

  it("explains that automatic meetings require ticket seats", async () => {
    // Provide an event ticket editor without available seats.
    const ticketTypesEditor = document.createElement("div");
    ticketTypesEditor.id = "ticket-types-ui";
    ticketTypesEditor.getConfiguredSeatTotal = () => 0;
    document.body.append(ticketTypesEditor);

    // Render otherwise valid automatic meeting settings.
    const element = await mountLitComponent("online-event-details", {
      endsAt: "2030-05-10T12:00",
      kind: "virtual",
      meetingMaxParticipants: { zoom: 100 },
      startsAt: "2030-05-10T10:00",
    });
    const automaticModeInput = element.renderRoot.querySelector('input[type="radio"][value="automatic"]');

    // The disabled option identifies ticket seats as the capacity source.
    expect(automaticModeInput.disabled).to.equal(true);
    expect(element.textContent).to.include(
      "Automatic meeting capacity is based on total seats across all ticket types.",
    );
    expect(element.textContent).to.include("Add seats to at least one ticket type in Tickets.");
  });

  it("disables automatic meeting creation for past events", async () => {
    // Create the capacity fixture required by automatic meeting validation.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "75";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Render the online-event-details fixture for a past event.
      const element = await mountLitComponent("online-event-details", {
        endsAt: "2025-05-10T12:00",
        eventPast: true,
        kind: "virtual",
        meetingMaxParticipants: { zoom: 100 },
        startsAt: "2025-05-10T10:00",
      });

      // The automatic option is disabled and explains the past-event rule.
      const automaticModeInput = element.renderRoot.querySelector('input[type="radio"][value="automatic"]');
      const automaticModeCard = automaticModeInput.nextElementSibling;
      expect(automaticModeInput.disabled).to.equal(true);
      expect(automaticModeCard.classList.contains("border-dashed")).to.equal(true);
      expect(automaticModeCard.classList.contains("bg-stone-50")).to.equal(true);
      expect(automaticModeCard.classList.contains("hover:shadow-sm")).to.equal(false);
      expect(element.textContent).to.include("Automatic meetings are not available for past events.");

      // Attempting to switch into automatic mode keeps the component manual.
      await element._handleModeChange({
        preventDefault() {},
        target: { value: "automatic" },
      });
      expect(element._mode).to.equal("manual");
      expect(element.getMeetingData()).to.include({
        meeting_requested: false,
      });
      expect(swal.calls[0]).to.include({
        text: "Automatic meetings are not available for past events.",
        icon: "info",
      });
    } finally {
      swal.restore();
    }
  });

  it("keeps synced past automatic meetings selected without enablement requirements", async () => {
    // Create the capacity fixture required by automatic meeting validation.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "75";
    document.body.append(capacity);

    // Render the online-event-details fixture for a synced past automatic meeting.
    const element = await mountLitComponent("online-event-details", {
      endsAt: "2025-05-10T12:00",
      eventPast: true,
      kind: "virtual",
      meetingInSync: true,
      meetingJoinUrl: "https://zoom.us/j/synced-past",
      meetingMaxParticipants: { zoom: 100 },
      meetingPassword: "past-auto",
      meetingProviderId: "zoom",
      meetingRequested: true,
      startsAt: "2025-05-10T10:00",
    });

    // The synced automatic meeting stays selected but avoids enablement copy.
    const automaticModeInput = element.renderRoot.querySelector('input[type="radio"][value="automatic"]');
    expect(automaticModeInput.checked).to.equal(true);
    expect(automaticModeInput.disabled).to.equal(true);
    expect(element.textContent).to.include(
      "This existing automatic meeting is preserved. New automatic meetings cannot be enabled for past events.",
    );
    expect(element.textContent).to.not.include("Complete these requirements to enable this option:");
    expect(element.textContent).to.include("Meeting synced");
    expect(element.textContent).to.include("https://zoom.us/j/synced-past");
    expect(element.getMeetingData()).to.include({
      meeting_requested: true,
      meeting_provider_id: "zoom",
    });
  });

  it("keeps a synced automatic meeting selected when the schedule exceeds meeting limits", async () => {
    // Create the capacity fixture required by automatic meeting validation.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "75";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Render a synced automatic meeting with a valid schedule.
      const element = await mountLitComponent("online-event-details", {
        endsAt: "2030-05-10T12:00",
        kind: "virtual",
        meetingInSync: true,
        meetingJoinUrl: "https://zoom.us/j/synced",
        meetingMaxParticipants: { zoom: 100 },
        meetingProviderId: "zoom",
        meetingRequested: true,
        startsAt: "2030-05-10T10:00",
      });

      // Move the end time beyond the meeting provider limit.
      element.endsAt = "2030-05-11T10:00";
      await element.updateComplete;

      // Automatic mode stays selected and explains the unmet requirement.
      const automaticModeInput = element.renderRoot.querySelector('input[type="radio"][value="automatic"]');
      expect(automaticModeInput.checked).to.equal(true);
      expect(automaticModeInput.disabled).to.equal(true);
      expect(element.textContent).to.include("Duration must be 5-720 minutes.");
      expect(swal.calls).to.have.length(0);

      // Saving is blocked until the schedule or meeting mode changes.
      expect(element.validate()).to.equal(false);
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0].text).to.include("must last between 5 and 720 minutes");
      expect(element.getMeetingData()).to.include({ meeting_requested: true });
    } finally {
      swal.restore();
      capacity.remove();
    }
  });

  it("blocks a synced event automatic meeting when ticket seats exceed the meeting limit", async () => {
    // Create a capacity fixture above the meeting participant limit.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "150";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Render a synced event-level automatic meeting.
      const element = await mountLitComponent("online-event-details", {
        endsAt: "2030-05-10T11:00",
        kind: "virtual",
        meetingInSync: true,
        meetingMaxParticipants: { zoom: 100 },
        meetingProviderId: "zoom",
        meetingRequested: true,
        startsAt: "2030-05-10T10:00",
      });

      // Event meetings keep enforcing the participant limit after syncing.
      expect(element.validate()).to.equal(false);
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0].text).to.include(
        "Total ticket seats (150) exceed the configured meeting participant limit (100)",
      );
    } finally {
      swal.restore();
      capacity.remove();
    }
  });

  it("accepts a synced session automatic meeting when event capacity exceeds the meeting limit", async () => {
    // Create a capacity fixture above the meeting participant limit.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "150";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Render a synced session automatic meeting.
      const element = await mountLitComponent("online-event-details", {
        endsAt: "2030-05-10T11:00",
        fieldNamePrefix: "sessions[0]",
        kind: "virtual",
        meetingInSync: true,
        meetingMaxParticipants: { zoom: 100 },
        meetingProviderId: "zoom",
        meetingRequested: true,
        startsAt: "2030-05-10T10:00",
      });

      // Synced session meetings skip the capacity rules for new meetings.
      expect(element.validate()).to.equal(true);
      expect(swal.calls).to.have.length(0);
    } finally {
      swal.restore();
      capacity.remove();
    }
  });

  it("retries a failed automatic meeting sync and transitions to pending", async () => {
    const originalFetch = window.fetch;
    const swal = mockSwal();
    const fetchCalls = [];
    let retriedEvents = 0;

    window.fetch = async (input, init) => {
      fetchCalls.push({ input, method: init?.method });
      return new Response(null, { status: 204 });
    };

    try {
      const element = await mountLitComponentWithAttributes("online-event-details", {
        attributes: {
          "meeting-error": "The meeting provider is currently unavailable.",
          "meeting-in-sync": "true",
          "meeting-requested": "true",
          "retry-url": "/dashboard/group/events/event-1/meeting/retry",
        },
      });
      element.addEventListener("meeting-sync-retried", () => {
        retriedEvents += 1;
      });

      expect(element.textContent).to.include("Meeting not synced");
      expect(element.textContent).to.include("Automatic retries have stopped.");
      const retryButton = element.renderRoot.querySelector("[data-retry-meeting-sync]");
      expect(retryButton).to.exist;

      retryButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await element.updateComplete;

      expect(fetchCalls).to.deep.equal([
        {
          input: "/dashboard/group/events/event-1/meeting/retry",
          method: "PUT",
        },
      ]);
      expect(retriedEvents).to.equal(1);
      expect(element.meetingError).to.equal("");
      expect(element.meetingInSync).to.equal(false);
      expect(element.textContent).to.include("Meeting not synced yet");
      expect(element.textContent).to.include("usually takes a few minutes");
      expect(element.renderRoot.querySelector("[data-retry-meeting-sync]")).to.equal(null);
      expect(swal.calls[0]).to.include({
        text: "Meeting sync requeued.",
        icon: "success",
      });
    } finally {
      window.fetch = originalFetch;
      swal.restore();
    }
  });

  it("surfaces retry rejection messages and keeps the error state", async () => {
    const originalFetch = window.fetch;
    const swal = mockSwal();

    window.fetch = async () => new Response("meeting sync is already pending", { status: 422 });

    try {
      const element = await mountLitComponentWithAttributes("online-event-details", {
        attributes: {
          "meeting-error": "The meeting provider is currently unavailable.",
          "meeting-in-sync": "true",
          "meeting-requested": "true",
          "retry-url": "/dashboard/group/events/event-1/meeting/retry",
        },
      });

      const retryButton = element.renderRoot.querySelector("[data-retry-meeting-sync]");
      retryButton.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await element.updateComplete;

      expect(element.meetingError).to.equal("The meeting provider is currently unavailable.");
      expect(element.renderRoot.querySelector("[data-retry-meeting-sync]")?.disabled).to.equal(false);
      expect(swal.calls[0]).to.include({
        text: "meeting sync is already pending",
        icon: "error",
      });
    } finally {
      window.fetch = originalFetch;
      swal.restore();
    }
  });

  it("explains when an uncreated automatic meeting missed start instead of staying pending", async () => {
    const element = await mountLitComponentWithAttributes("online-event-details", {
      attributes: {
        "meeting-requested": "true",
        "meeting-started": "",
      },
    });
    const text = element.textContent.replace(/\s+/g, " ");

    expect(text).to.include("Meeting not synced");
    expect(text).to.include(
      "Automatic meeting creation did not complete before this event started and will no longer run.",
    );
    expect(text).to.not.include("usually takes a few minutes");
  });

  it("explains when an uncreated automatic meeting is waiting for event publication", async () => {
    for (const attributes of [
      {
        "event-unpublished": "",
        "meeting-requested": "true",
      },
      {
        "event-unpublished": "",
        "meeting-in-sync": "true",
        "meeting-requested": "true",
      },
    ]) {
      const element = await mountLitComponentWithAttributes("online-event-details", {
        attributes,
      });
      const text = element.textContent.replace(/\s+/g, " ");

      expect(text).to.include("Meeting not synced yet");
      expect(text).to.not.include("Meeting synced");
      expect(text).to.include("It will be created once the event is published.");
      expect(text).to.not.include("usually takes a few minutes");
    }
  });

  it("explains when a started draft with meeting-in-sync true has no created meeting", async () => {
    const element = await mountLitComponentWithAttributes("online-event-details", {
      attributes: {
        "event-unpublished": "",
        "meeting-in-sync": "true",
        "meeting-requested": "true",
        "meeting-started": "",
      },
    });
    const text = element.textContent.replace(/\s+/g, " ");

    expect(text).to.include("Meeting not synced");
    expect(text).to.not.include("Meeting synced");
    expect(text).to.include(
      "Automatic meeting creation did not complete before this event started and will no longer run.",
    );
  });

  it("hides retry sync when a meeting with a prior error is already queued for sync", async () => {
    const element = await mountLitComponentWithAttributes("online-event-details", {
      attributes: {
        "meeting-error": "The meeting provider is currently unavailable.",
        "meeting-requested": "true",
        "retry-url": "/dashboard/group/events/event-1/meeting/retry",
      },
    });
    const text = element.textContent.replace(/\s+/g, " ");

    expect(element.renderRoot.querySelector("[data-retry-meeting-sync]")).to.equal(null);
    expect(text).to.include("A new sync attempt is already pending.");
    expect(text).to.not.include("Automatic retries have stopped.");
  });

  it("does not warn about deleting an automatic meeting after switching from a saved manual link to automatic and back", async () => {
    // Create the capacity fixture required to switch from manual to automatic mode.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "50";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      const element = await mountLitComponent("online-event-details", {
        endsAt: "2030-05-10T12:00",
        kind: "virtual",
        meetingJoinUrl: "https://example.com/manual-room",
        meetingMaxParticipants: { zoom: 100 },
        startsAt: "2030-05-10T10:00",
      });

      // Switch to automatic and verify the old manual join URL is not displayed as a provider link.
      await element._handleModeChange({
        preventDefault() {},
        target: { value: "automatic" },
      });
      await element.updateComplete;
      expect(element._mode).to.equal("automatic");
      expect(element.textContent).to.not.include("https://example.com/manual-room");

      // Switch immediately back to manual without saving and verify no deletion warning appears.
      await element._handleModeChange({
        preventDefault() {},
        target: { value: "manual" },
      });
      expect(element._mode).to.equal("manual");
      expect(swal.calls).to.have.length(0);
    } finally {
      capacity.remove();
      swal.restore();
    }
  });

  it("does not warn about deleting a meeting when meetingInSync is true without join URL or password", async () => {
    // Render a failed or draft automatic meeting that has no provider meeting details yet.
    const swal = mockSwal();

    try {
      const element = await mountLitComponentWithAttributes("online-event-details", {
        attributes: {
          "meeting-error": "The meeting provider is currently unavailable.",
          "meeting-in-sync": "true",
          "meeting-requested": "true",
        },
      });

      // Switching to manual succeeds without claiming an existing meeting will be deleted.
      await element._handleModeChange({
        preventDefault() {},
        target: { value: "manual" },
      });

      expect(element._mode).to.equal("manual");
      expect(swal.calls).to.have.length(0);
    } finally {
      swal.restore();
    }
  });

  it("confirms deleting an existing meeting when a provider password is present without a join URL", async () => {
    // Render an automatic meeting that only has a provider password stored.
    const swal = mockSwal();
    swal.setNextResult({ isConfirmed: false });

    try {
      const element = await mountLitComponentWithAttributes("online-event-details", {
        attributes: {
          "meeting-password": "secret-pass",
          "meeting-requested": "true",
        },
      });

      // Switching to manual asks for deletion confirmation and stays automatic on cancel.
      await element._handleModeChange({
        preventDefault() {},
        target: { value: "manual" },
      });

      expect(element._mode).to.equal("automatic");
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({
        icon: "warning",
        text: "Switching to manual mode will delete the automatically created meeting. This action cannot be undone. Do you want to continue?",
      });
    } finally {
      swal.restore();
    }
  });

  it("still confirms deleting an existing meeting when switching to manual after a retry", async () => {
    const originalFetch = window.fetch;
    const swal = mockSwal();
    swal.setNextResult({ isConfirmed: false });

    window.fetch = async () => new Response(null, { status: 204 });

    try {
      const element = await mountLitComponentWithAttributes("online-event-details", {
        attributes: {
          "meeting-error": "The meeting provider is currently unavailable.",
          "meeting-in-sync": "true",
          "meeting-join-url": "https://zoom.us/j/existing-meeting",
          "meeting-requested": "true",
          "retry-url": "/dashboard/group/events/event-1/meeting/retry",
        },
      });

      element.renderRoot.querySelector("[data-retry-meeting-sync]").click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await element.updateComplete;

      expect(element.meetingInSync).to.equal(false);

      await element._handleModeChange({
        preventDefault() {},
        target: { value: "manual" },
      });

      expect(element._mode).to.equal("automatic");
      expect(swal.calls[1]).to.include({
        icon: "warning",
        text: "Switching to manual mode will delete the automatically created meeting. This action cannot be undone. Do you want to continue?",
      });
    } finally {
      window.fetch = originalFetch;
      swal.restore();
    }
  });

  it("hides retry sync when the meeting has already started", async () => {
    const element = await mountLitComponentWithAttributes("online-event-details", {
      attributes: {
        "meeting-error": "The meeting provider is currently unavailable.",
        "meeting-in-sync": "true",
        "meeting-requested": "true",
        "meeting-started": "",
        "retry-url": "/dashboard/group/events/event-1/meeting/retry",
      },
    });
    const text = element.textContent.replace(/\s+/g, " ");

    expect(element.renderRoot.querySelector("[data-retry-meeting-sync]")).to.equal(null);
    expect(text).to.include("meetings cannot be synced after the event has started");
  });

  it("measures automatic meeting availability in the event timezone", async () => {
    // Create the capacity and event timezone fixtures read by availability checks.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "50";
    const timezone = document.createElement("input");
    timezone.name = "timezone";
    timezone.value = "America/New_York";
    document.body.append(capacity, timezone);

    try {
      // Render a 13-hour wall-clock schedule spanning the New York spring-forward change.
      const element = await mountLitComponent("online-event-details", {
        endsAt: "2030-03-10T08:00",
        kind: "virtual",
        meetingMaxParticipants: { zoom: 100 },
        startsAt: "2030-03-09T19:00",
      });

      // The schedule lasts 720 minutes in the event timezone, within the duration limit.
      const automaticModeInput = element.renderRoot.querySelector('input[type="radio"][value="automatic"]');
      expect(automaticModeInput.disabled).to.equal(false);
      expect(element.textContent).to.not.include("Duration must be");
    } finally {
      capacity.remove();
      timezone.remove();
    }
  });

  it("does not render an unsafe synced meeting URL", async () => {
    // Mount synced meeting details with an unsafe join URL.
    const element = await mountLitComponent("online-event-details", {
      meetingInSync: true,
      meetingJoinUrl: "javascript:alert(1)",
      meetingRequested: true,
    });

    // Verify the synced state remains visible without exposing the URL.
    expect(element.textContent).to.include("Meeting synced");
    expect(element.querySelector('a[href^="javascript:"]')).to.equal(null);
    expect(element.textContent).to.not.include("javascript:alert(1)");
  });

  it("removes the capacity input listener when disconnected", async () => {
    // Create the capacity input fixture.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    document.body.append(capacity);

    // Track listener cleanup on the capacity input.
    const originalRemoveEventListener = capacity.removeEventListener.bind(capacity);
    const removedListeners = [];
    capacity.removeEventListener = (type, listener, options) => {
      removedListeners.push({ type, listener, options });
      return originalRemoveEventListener(type, listener, options);
    };

    try {
      // Render the online-event-details fixture.
      const element = await mountLitComponent("online-event-details", {
        meetingMaxParticipants: { zoom: 100 },
      });
      const capacityInputHandler = element._capacityInputHandler;

      // Disconnect the component to trigger lifecycle cleanup.
      element.remove();

      // The stored capacity input handler is removed on disconnect.
      expect(
        removedListeners.some(({ type, listener }) => type === "input" && listener === capacityInputHandler),
      ).to.equal(true);
    } finally {
      // Restore the native listener removal method.
      capacity.removeEventListener = originalRemoveEventListener;
    }
  });

  it("does not copy synced automatic meeting details into manual fields", async () => {
    // Render the online-event-details fixture.
    const element = await mountLitComponent("online-event-details", {
      meetingInSync: true,
      meetingJoinUrl: "https://zoom.us/j/synced",
      meetingRecordingRawUrls: ["https://zoom.us/rec/share/synced"],
      meetingRequested: true,
    });

    // Mock the external browser library.
    globalThis.Swal = {
      fire: async () => ({ isConfirmed: true }),
    };

    // Apply the selected meeting mode and update related fields.
    await element._handleModeChange({
      preventDefault() {},
      target: { value: "manual" },
    });

    // No copy synced automatic meeting details into manual fields.
    expect(element._mode).to.equal("manual");
    expect(element._joinUrl).to.equal("");
    expect(element._recordingUrl).to.equal("");
    expect(element.getMeetingData()).to.deep.equal({
      meeting_join_instructions: "",
      meeting_join_url: "",
      meeting_recording_published: false,
      meeting_recording_requested: true,
      meeting_recording_url: "",
      meeting_requested: false,
      meeting_provider_id: "",
    });
  });

  it("restores synced automatic recording when switching back without saving", async () => {
    // Render the online-event-details fixture.
    const element = await mountLitComponent("online-event-details", {
      endsAt: "2030-05-10T12:00",
      kind: "virtual",
      meetingInSync: true,
      meetingJoinUrl: "https://zoom.us/j/synced",
      meetingRecordingRawUrls: ["https://zoom.us/rec/share/synced"],
      meetingRequested: true,
      startsAt: "2030-05-10T10:00",
    });

    // Mock the external browser library.
    globalThis.Swal = {
      fire: async () => ({ isConfirmed: true }),
    };

    // Apply the selected meeting mode and update related fields.
    await element._handleModeChange({
      preventDefault() {},
      target: { value: "manual" },
    });
    await element._handleModeChange({
      preventDefault() {},
      target: { value: "automatic" },
    });

    // Restored synced automatic recording when switching back without saving.
    expect(element._mode).to.equal("automatic");
    expect(element._joinUrl).to.equal("");
    expect(element._rawRecordingUrls).to.deep.equal(["https://zoom.us/rec/share/synced"]);
    expect(element._recordingUrl).to.equal("");
    expect(element.getMeetingData()).to.deep.equal({
      meeting_join_instructions: "",
      meeting_join_url: "",
      meeting_recording_published: false,
      meeting_recording_requested: true,
      meeting_recording_url: "",
      meeting_requested: true,
      meeting_provider_id: "zoom",
    });
  });

  it("keeps automatic recording edits when switching to manual without saving", async () => {
    // Render the online-event-details fixture.
    const element = await mountLitComponent("online-event-details", {
      meetingInSync: true,
      meetingRecordingRawUrls: ["https://zoom.us/rec/share/synced"],
      meetingRequested: true,
    });

    // Mock the external browser library.
    globalThis.Swal = {
      fire: async () => ({ isConfirmed: true }),
    };

    // Normalize the recording URL and update derived state.
    element._handleRecordingUrlChange({
      target: { value: " https://youtube.com/watch?v=processed " },
    });
    await element._handleModeChange({
      preventDefault() {},
      target: { value: "manual" },
    });

    // The manual mode keeps the edited recording URL without saving first.
    expect(element._mode).to.equal("manual");
    expect(element._recordingUrl).to.equal(" https://youtube.com/watch?v=processed ");
    expect(element.getMeetingData()).to.deep.equal({
      meeting_join_instructions: "",
      meeting_join_url: "",
      meeting_recording_published: false,
      meeting_recording_requested: true,
      meeting_recording_url: "https://youtube.com/watch?v=processed",
      meeting_requested: false,
      meeting_provider_id: "",
    });
  });

  it("preserves recording overrides when switching from manual to automatic mode", async () => {
    // Create the input fixture.
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "150";
    document.body.append(capacity);

    // Render the online-event-details fixture.
    const element = await mountLitComponent("online-event-details", {
      endsAt: "2030-05-10T12:00",
      kind: "virtual",
      meetingJoinUrl: " https://example.com/join ",
      meetingRecordingUrl: " https://youtube.com/watch?v=processed ",
      startsAt: "2030-05-10T10:00",
    });

    // Apply the selected meeting mode and update related fields.
    await element._handleModeChange({
      preventDefault() {},
      target: { value: "automatic" },
    });

    // Automatic mode preserves the processed recording URL.
    expect(element._mode).to.equal("automatic");
    expect(element._joinUrl).to.equal("");
    expect(element._recordingUrl).to.equal(" https://youtube.com/watch?v=processed ");
    expect(element.getMeetingData()).to.deep.equal({
      meeting_join_instructions: "",
      meeting_join_url: "",
      meeting_recording_published: false,
      meeting_recording_requested: true,
      meeting_recording_url: "https://youtube.com/watch?v=processed",
      meeting_requested: true,
      meeting_provider_id: "zoom",
    });
  });

  it("returns automatic recording overrides for session meeting data", async () => {
    // Render the online-event-details fixture.
    const element = await mountLitComponent("online-event-details", {
      fieldNamePrefix: "sessions[0]",
      meetingRecordingRawUrls: ["https://example.com/original"],
    });

    // Apply the recording URL change.
    element._mode = "automatic";
    element._createMeeting = true;
    element._providerId = "zoom";
    element._handleRecordingUrlChange({
      target: { value: " https://youtube.com/watch?v=session-processed " },
    });

    // Session meeting data uses the processed recording override.
    expect(element.getMeetingData()).to.deep.equal({
      meeting_join_instructions: "",
      meeting_join_url: "",
      meeting_recording_published: false,
      meeting_recording_requested: true,
      meeting_recording_url: "https://youtube.com/watch?v=session-processed",
      meeting_requested: true,
      meeting_provider_id: "zoom",
    });
  });

  it("resyncs mode radios after canceling mode-switch confirmations so clicking again prompts again", async () => {
    const capacity = document.createElement("input");
    capacity.id = "capacity";
    capacity.value = "50";
    document.body.append(capacity);
    const swal = mockSwal();

    try {
      // Case 1: Delete existing automatic meeting -> "No, keep automatic".
      const existingAutomatic = await mountLitComponent("online-event-details", {
        endsAt: "2030-05-10T12:00",
        kind: "virtual",
        meetingInSync: true,
        meetingJoinUrl: "https://zoom.us/j/existing",
        meetingMaxParticipants: { zoom: 100 },
        meetingProviderId: "zoom",
        meetingRequested: true,
        startsAt: "2030-05-10T10:00",
      });
      const manualRadio1 = existingAutomatic.renderRoot.querySelector('input[type="radio"][value="manual"]');
      const autoRadio1 = existingAutomatic.renderRoot.querySelector('input[type="radio"][value="automatic"]');

      swal.setNextResult({ isConfirmed: false });
      manualRadio1.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await existingAutomatic.updateComplete;
      expect(existingAutomatic._mode).to.equal("automatic");
      expect(manualRadio1.checked).to.equal(false);
      expect(autoRadio1.checked).to.equal(true);
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({ cancelButtonText: "No, keep automatic" });

      // Clicking manual a second time fires change and shows the confirmation dialog again.
      swal.setNextResult({ isConfirmed: false });
      manualRadio1.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await existingAutomatic.updateComplete;
      expect(swal.calls).to.have.length(2);
      expect(swal.calls[1]).to.include({ cancelButtonText: "No, keep automatic" });
      expect(manualRadio1.checked).to.equal(false);

      // Case 2: Disable automatic settings with hosts -> "No, keep settings".
      swal.calls.length = 0;
      const automaticWithHosts = await mountLitComponent("online-event-details", {
        endsAt: "2030-05-10T12:00",
        kind: "virtual",
        meetingHosts: ["host@example.com"],
        meetingMaxParticipants: { zoom: 100 },
        meetingProviderId: "zoom",
        meetingRequested: true,
        startsAt: "2030-05-10T10:00",
      });
      const manualRadio2 = automaticWithHosts.renderRoot.querySelector('input[type="radio"][value="manual"]');

      swal.setNextResult({ isConfirmed: false });
      manualRadio2.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await automaticWithHosts.updateComplete;
      expect(manualRadio2.checked).to.equal(false);
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({ cancelButtonText: "No, keep settings" });

      swal.setNextResult({ isConfirmed: false });
      manualRadio2.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await automaticWithHosts.updateComplete;
      expect(swal.calls).to.have.length(2);
      expect(swal.calls[1]).to.include({ cancelButtonText: "No, keep settings" });
      expect(manualRadio2.checked).to.equal(false);

      // Case 3: Switch from manual to automatic when meetingInSync is true -> "No, keep manual".
      swal.calls.length = 0;
      const manualWithSyncedMeeting = await mountLitComponent("online-event-details", {
        endsAt: "2030-05-10T12:00",
        kind: "virtual",
        meetingInSync: true,
        meetingMaxParticipants: { zoom: 100 },
        meetingProviderId: "zoom",
        meetingRequested: false,
        startsAt: "2030-05-10T10:00",
      });
      manualWithSyncedMeeting._mode = "manual";
      await manualWithSyncedMeeting.updateComplete;
      const autoRadio3 = manualWithSyncedMeeting.renderRoot.querySelector(
        'input[type="radio"][value="automatic"]',
      );

      swal.setNextResult({ isConfirmed: false });
      autoRadio3.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await manualWithSyncedMeeting.updateComplete;
      expect(autoRadio3.checked).to.equal(false);
      expect(swal.calls).to.have.length(1);
      expect(swal.calls[0]).to.include({ cancelButtonText: "No, keep manual" });

      swal.setNextResult({ isConfirmed: false });
      autoRadio3.click();
      await new Promise((resolve) => setTimeout(resolve, 0));
      await manualWithSyncedMeeting.updateComplete;
      expect(swal.calls).to.have.length(2);
      expect(swal.calls[1]).to.include({ cancelButtonText: "No, keep manual" });
      expect(autoRadio3.checked).to.equal(false);
    } finally {
      capacity.remove();
      swal.restore();
    }
  });

  it("positions mode option labels so focusing a hidden radio cannot scroll an outer container", async () => {
    const element = await mountLitComponent("online-event-details", { kind: "virtual" });

    const radios = element.renderRoot.querySelectorAll('input[type="radio"].sr-only');
    expect(radios).to.have.length(2);
    for (const radio of radios) {
      const label = radio.closest("label");
      expect(label).to.exist;
      expect(label.classList.contains("relative")).to.equal(true);
    }
  });
});
