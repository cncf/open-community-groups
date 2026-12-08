import { expect, test } from "../../fixtures.js";

import {
  TEST_CFS_EVENT_SLUG,
  TEST_CFS_WINDOW_EVENTS,
  TEST_CFS_WORKSHOP_LABEL_ID,
  TEST_COMMUNITY_NAME,
  TEST_EVENT_IDS,
  TEST_GROUP_SLUGS,
  TEST_USER_IDS,
} from "../../seed.js";
import { expectDialogClosed, navigateToEvent, uniqueName, waitForActionResponse } from "../../utils.js";

test.describe("event page call for speakers", () => {
  test("upcoming submission windows explain why proposals are disabled", async ({ page }) => {
    // Load the event with an upcoming submission window.
    const cfsEvent = TEST_CFS_WINDOW_EVENTS.upcoming;
    await navigateToEvent(page, TEST_COMMUNITY_NAME, TEST_GROUP_SLUGS.community1.alpha, cfsEvent.slug);

    // Verify the event and Call for Speakers section are visible.
    await expect(page.getByRole("heading", { level: 1, name: cfsEvent.name })).toBeVisible();
    await expect(page.getByText("Call for Speakers", { exact: true })).toBeVisible();

    // Find the proposal action and verify its explanation.
    const submitButton = page.getByRole("button", {
      name: "Submit session proposal",
    });
    await expect(submitButton).toBeDisabled();
    await expect(submitButton).toHaveAttribute("title", "Call for Speakers will open soon");
  });

  test("closed submission windows hide the call for speakers section", async ({ page }) => {
    // Load the event with a closed submission window.
    const cfsEvent = TEST_CFS_WINDOW_EVENTS.closed;
    await navigateToEvent(page, TEST_COMMUNITY_NAME, TEST_GROUP_SLUGS.community1.alpha, cfsEvent.slug);

    // Verify the event renders without the Call for Speakers section.
    await expect(page.getByRole("heading", { level: 1, name: cfsEvent.name })).toBeVisible();
    await expect(page.getByText("Call for Speakers", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Submit session proposal" })).toHaveCount(0);
  });

  test("public event page renders the call for speakers section for an open event", async ({ page }) => {
    // Load the event page with an open call for speakers.
    await navigateToEvent(page, TEST_COMMUNITY_NAME, TEST_GROUP_SLUGS.community1.alpha, TEST_CFS_EVENT_SLUG);

    // Verify the call for speakers section describes the open submission.
    await expect(page.getByText("Call for Speakers", { exact: true })).toBeVisible();
    await expect(page.getByText(/Submissions open:/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Submit session proposal" })).toBeEnabled();
  });

  test("anonymous users are prompted to sign in before opening the submission flow", async ({ page }) => {
    // Load the CFS event as a guest.
    await navigateToEvent(page, TEST_COMMUNITY_NAME, TEST_GROUP_SLUGS.community1.alpha, TEST_CFS_EVENT_SLUG);

    // Request proposal submission from the public event page.
    await page.getByRole("button", { name: "Submit session proposal" }).click();

    // Verify guests are prompted to sign in before submitting proposals.
    await expect(page.getByText("You need to sign in to submit a proposal for this event.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Sign in" })).toBeVisible();
  });

  test("logged in users without proposals see a link to manage session proposals", async ({
    adminCommunityPage,
  }) => {
    // Load the CFS event as a logged-in user without proposals.
    await navigateToEvent(
      adminCommunityPage,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUGS.community1.alpha,
      TEST_CFS_EVENT_SLUG,
    );

    // Open the proposal submission modal.
    await adminCommunityPage.getByRole("button", { name: "Submit session proposal" }).click();

    // Target the empty proposal modal and manage link.
    const modal = adminCommunityPage.getByRole("dialog", {
      name: "Submit a proposal",
    });
    const manageLink = modal.getByRole("link", {
      name: "Manage session proposals",
    });

    // Verify members without proposals can reach proposal management.
    await expect(
      modal.getByText("It looks like you haven't created any session proposals yet."),
    ).toBeVisible();
    await expect(manageLink).toHaveAttribute("href", "/dashboard/user?tab=session-proposals");
  });

  test("the submit proposal modal distinguishes eligible and already-submitted proposals", async ({
    member1Page,
  }) => {
    // Load the CFS event as a member with proposal options.
    await navigateToEvent(
      member1Page,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUGS.community1.alpha,
      TEST_CFS_EVENT_SLUG,
    );

    // Open the proposal submission modal.
    await member1Page.getByRole("button", { name: "Submit session proposal" }).click();

    // Verify the proposal modal separates eligible and submitted proposals.
    const modal = member1Page.getByRole("dialog", { name: "Submit a proposal" });
    await expect(modal).toBeVisible();
    await expect(modal.locator("#session_proposal_id")).toBeVisible();
    await expect(modal.locator("label-selector#cfs-submission-labels")).toBeVisible();
    await expect(
      modal.getByText("Proposals already submitted to this event will appear disabled."),
    ).toBeVisible();

    // Verify members with proposals can reach proposal management.
    await expect(modal.getByRole("link", { name: "Session proposals" })).toHaveAttribute(
      "href",
      "/dashboard/user?tab=session-proposals",
    );

    // Find the ready option.
    const readyOption = member1Page.locator('option[value="99999999-9999-9999-9999-999999999801"]');
    const submittedOption = member1Page.locator('option[value="99999999-9999-9999-9999-999999999802"]');

    // Assert the expected text is rendered.
    await expect(readyOption).toContainText("Cloud Native Operations Deep Dive");
    await expect(submittedOption).toContainText("Platform Reliability Patterns");
    await expect(submittedOption).toHaveAttribute("disabled", "");
  });

  test("proposal submission stays disabled until an eligible proposal is selected", async ({
    member1Page,
  }) => {
    // Load the open Call for Speakers event as a member with proposals.
    await navigateToEvent(
      member1Page,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUGS.community1.alpha,
      TEST_CFS_EVENT_SLUG,
    );

    // Open the proposal submission modal.
    const openModalButton = member1Page.getByRole("button", {
      name: "Submit session proposal",
    });
    await openModalButton.click();

    // Find the proposal controls and verify submission starts disabled.
    const modal = member1Page.getByRole("dialog", {
      name: "Submit a proposal",
    });
    const proposalSelect = modal.getByLabel("Session proposal");
    const submitButton = modal.getByRole("button", {
      name: "Submit proposal",
    });
    await expect(submitButton).toBeDisabled();
    await expect(
      modal.getByText("Optional labels help organizers categorize your submission."),
    ).toBeVisible();

    // Select an eligible proposal and verify submission becomes available.
    await proposalSelect.selectOption("99999999-9999-9999-9999-999999999801");
    await expect(submitButton).toBeEnabled();

    // Cancel the flow and verify the public action remains available.
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(modal).toBeHidden();
    await expect(openModalButton).toBeVisible();
  });

  test("the proposal modal closes from its Close button and its overlay", async ({ member1Page }) => {
    // Load the open Call for Speakers event as a member with proposals.
    await navigateToEvent(
      member1Page,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUGS.community1.alpha,
      TEST_CFS_EVENT_SLUG,
    );
    const openModalButton = member1Page.getByRole("button", { name: "Submit session proposal" });
    const modal = member1Page.getByRole("dialog", { name: "Submit a proposal" });

    // Open the modal and close it with its Close button.
    await openModalButton.click();
    await expect(modal).toBeVisible();
    await modal.getByRole("button", { name: "Close modal", exact: true }).click();
    await expectDialogClosed(member1Page, modal, { opener: openModalButton });

    // Reopen the modal and close it by clicking the overlay outside the panel.
    await openModalButton.click();
    await expect(modal).toBeVisible();
    await member1Page.locator("#overlay-cfs-modal").click({ position: { x: 5, y: 5 } });
    await expectDialogClosed(member1Page, modal, { opener: openModalButton });
  });

  test("failed proposal submission preserves the selection for retry", async ({ member1Page }) => {
    // Load the open CFS event before intercepting its submission endpoint.
    await navigateToEvent(
      member1Page,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUGS.community1.alpha,
      TEST_CFS_EVENT_SLUG,
    );
    const submissionPath = `**/${TEST_COMMUNITY_NAME}/event/${TEST_EVENT_IDS.alpha.cfsSummit}/cfs-submissions`;
    try {
      // Return a local server failure for proposal submission.
      await member1Page.route(submissionPath, (route) =>
        route.fulfill({
          body: "Temporary proposal failure",
          contentType: "text/plain",
          status: 500,
        }),
      );

      // Select an eligible proposal and submit the simulated failure.
      await member1Page.getByRole("button", { name: "Submit session proposal" }).click();
      const modal = member1Page.getByRole("dialog", {
        name: "Submit a proposal",
      });
      const proposalSelect = modal.getByLabel("Session proposal");
      const submitButton = modal.getByRole("button", {
        name: "Submit proposal",
      });
      await proposalSelect.selectOption("99999999-9999-9999-9999-999999999801");
      await waitForActionResponse(member1Page, () => submitButton.click(), {
        method: "POST",
        status: 500,
        urlIncludes: "/cfs-submissions",
      });

      // Verify the modal keeps the user's choice and restores retry controls.
      await expect(modal).toBeVisible();
      await expect(proposalSelect).toHaveValue("99999999-9999-9999-9999-999999999801");
      await expect(submitButton).toBeEnabled();
    } finally {
      // Restore the real proposal submission endpoint.
      await member1Page.unroute(submissionPath);
    }
  });

  test("a member submits a labeled proposal from the bottom sheet @mobile", async ({
    owned,
    pending1Page,
  }) => {
    // Own a ready proposal for the member.
    const { proposalId, title } = owned.sessionProposal({
      title: uniqueName("phone cfs proposal"),
      userId: TEST_USER_IDS.pending1,
    });

    // Open the proposal sheet from the full-width button.
    await navigateToEvent(
      pending1Page,
      TEST_COMMUNITY_NAME,
      TEST_GROUP_SLUGS.community1.alpha,
      TEST_CFS_EVENT_SLUG,
    );
    const openModalButton = pending1Page.getByRole("button", { name: "Submit session proposal" });
    await openModalButton.click();
    const sheet = pending1Page.getByRole("dialog", { name: "Submit a proposal" });
    await expect(sheet.locator(".sheet-panel")).toHaveAttribute("data-sheet-drag", "");

    // Pick the proposal, then a label from a list that opens fully inside the viewport.
    await sheet.getByLabel("Session proposal").selectOption({ label: title });
    const labelSelector = sheet.locator("label-selector#cfs-submission-labels");
    await labelSelector.getByRole("combobox").click();
    const workshopOption = labelSelector.getByRole("option", { name: "Workshop", exact: true });
    await expect(workshopOption).toBeInViewport({ ratio: 1 });
    await workshopOption.click();
    await expect(labelSelector.getByRole("button", { name: "Remove Workshop", exact: true })).toBeVisible();

    // Submit from the sheet's own action; the click scrolls the sheet body and fails if the
    // action is clipped or covered.
    const submitButton = sheet.getByRole("button", { name: "Submit proposal" });
    const response = await waitForActionResponse(pending1Page, () => submitButton.click(), {
      method: "POST",
      pathname: `/${TEST_COMMUNITY_NAME}/event/${TEST_EVENT_IDS.alpha.cfsSummit}/cfs-submissions`,
      status: 200,
    });

    // Verify the request carried the picked proposal and its Workshop label.
    const submitted = new URLSearchParams(response.request().postData() ?? "");
    expect(submitted.get("session_proposal_id")).toBe(proposalId);
    expect(submitted.getAll("label_ids[]")).toEqual([TEST_CFS_WORKSHOP_LABEL_ID]);

    // Verify the swapped notice shows in the still-open sheet and the proposal is now taken.
    await expect(sheet.getByText("Submission received. We'll review it soon.")).toBeInViewport();
    await expect(sheet.locator(`option[value="${proposalId}"]`)).toBeDisabled();
    await expect(sheet.locator(".sheet-panel")).toHaveAttribute("data-sheet-drag", "");

    // Close the sheet and verify focus returns to the page action.
    await sheet.getByRole("button", { name: "Close modal", exact: true }).click();
    await expectDialogClosed(pending1Page, sheet, { opener: openModalButton });
  });
});
