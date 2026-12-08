import { expect, test } from "../../../fixtures.js";
import {
  CLOSED_MANUAL_INVITATION_OFFER_ID,
  resetClosedWindowManualInvitation,
} from "../../../data-graphs/invitations.js";
import { TEST_REGISTRATION_WINDOW_EVENTS } from "../../../seed.js";
import { waitForActionResponse } from "../../../utils.js";
import { openUserDashboardPath } from "../helpers.js";
import { openEventOfferActions } from "./helpers.js";

test.describe("user dashboard invitations view — answers", () => {
  test("manual invitation answers can be submitted after registration closes", async ({ member2Page }) => {
    const event = TEST_REGISTRATION_WINDOW_EVENTS.questionsManualInviteClosed;

    // Restore the closed-window organizer invitation before loading it.
    resetClosedWindowManualInvitation();

    try {
      // Load the invitation and open its claim flow.
      await openUserDashboardPath("/dashboard/user?tab=invitations", member2Page);
      const dashboardContent = member2Page.locator("#dashboard-content");
      const offerRow = dashboardContent.locator("tr", {
        hasText: event.name,
      });
      await expect(offerRow).toContainText("Organizer invitation");
      await openEventOfferActions(offerRow);
      await offerRow.getByRole("menuitem", { name: "Claim offer" }).click();

      // Answer the required registration question in the claim modal.
      const claimModal = member2Page.getByRole("dialog", {
        name: "Claim offer",
      });
      const answer = "I need a quiet workspace after the public registration deadline.";
      await expect(claimModal).toContainText("Registration questions");
      await claimModal
        .locator("fieldset", {
          hasText: "What should the organizers know?",
        })
        .locator("textarea")
        .fill(answer);

      // Claim the offer and verify its serialized answer contract.
      const claimRequest = member2Page.waitForRequest(
        (request) => request.method() === "POST" && request.url().includes(`/event/${event.id}/checkout`),
      );
      await waitForActionResponse(
        member2Page,
        () => claimModal.getByRole("button", { name: "Claim offer", exact: true }).click(),
        {
          method: "POST",
          urlIncludes: `/event/${event.id}/checkout`,
        },
      );
      const requestData = new URLSearchParams((await claimRequest).postData() ?? "");
      expect(requestData.get("admission_offer_id")).toBe(CLOSED_MANUAL_INVITATION_OFFER_ID);
      expect(JSON.parse(requestData.get("registration_answers"))).toEqual({
        answers: [
          {
            question_id: "57555555-5555-5555-5555-555555555910",
            value: answer,
          },
        ],
      });
      await expect(offerRow).toHaveCount(0);

      // The accepted offer becomes durable attendance despite the closed window.
      await openUserDashboardPath("/dashboard/user?tab=events", member2Page);
      const eventRow = member2Page.locator("#dashboard-content tr", {
        hasText: event.name,
      });
      await expect(eventRow).toContainText("Attendee");
    } finally {
      // Restore the seeded invitation for later tests.
      resetClosedWindowManualInvitation();
    }
  });
});
