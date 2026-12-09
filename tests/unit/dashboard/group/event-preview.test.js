import { expect } from "@open-wc/testing";

import {
  buildEventPreviewPayload,
  initializeEventPreview,
  openEventPreviewModal,
} from "/static/js/dashboard/group/event-preview.js";
import { waitForMicrotask } from "/tests/unit/test-utils/async.js";
import { useDashboardTestEnv } from "/tests/unit/test-utils/env.js";
import { mockFetch } from "/tests/unit/test-utils/network.js";

// Mount preview page for the test.
const mountPreviewPage = ({ testEvent = false } = {}) => {
  document.body.innerHTML = `
    <div id="dashboard-content"
         data-community="test-community"
         data-community-display-name="Test Community"
         data-community-logo-url="/community.svg"
         data-community-banner-url="/community-banner.png"
         data-group-name="Test Group"
         data-group-slug="test-group">
      <div data-event-page="add">
        <form id="details-form" data-event-form>
          <input name="name" value="Draft Event" />
          <input name="capacity" value="" />
          <input name="meetup_url" value="https://meetup.example/events/draft" />
          <input name="luma_url" value="https://luma.example/draft" />
          <input id="test_event"
                 name="test_event"
                 type="hidden"
                 value="${testEvent ? "true" : "false"}" />
          <select id="kind_id" name="kind_id">
            <option value="">Select</option>
            <option value="hybrid" selected>Hybrid</option>
          </select>
          <select id="category_id" name="category_id">
            <option value="">Select</option>
            <option value="cat-1" selected>Meetup</option>
          </select>
          <textarea name="description">Draft description</textarea>
        </form>
        <form id="date-venue-form" data-event-form>
          <input name="starts_at" value="2026-06-01T18:30" />
          <input name="timezone" value="America/Los_Angeles" />
        </form>
        <form id="sessions-form" data-event-form>
          <input name="sessions[0][name]" value="Opening session" />
          <input name="sessions[0][starts_at]" value="2026-06-01T19:00" />
        </form>
        <form id="cohosts-form" data-event-form>
          <cohosts-selector></cohosts-selector>
          <input name="cohost_group_ids[0]" value="group-1" />
          <input name="cohost_group_ids_present" value="true" />
          <input name="cohosts_revision" value="2" />
        </form>
        <form id="contributors-form" data-event-form>
          <speakers-selector field-name-prefix="speakers"></speakers-selector>
          <user-search-selector field-name="hosts"></user-search-selector>
          <user-search-selector field-name="organizers"></user-search-selector>
          <input type="hidden" name="organizers[]" value="organizer-1" />
          <input type="hidden" name="organizers_present" value="true" />
          <sponsors-section></sponsors-section>
        </form>
        <form id="payments-form" data-event-form>
          <input name="payment_currency_code" value="USD" />
          <input name="ticket_types[0][title]" value="General admission" />
          <input name="ticket_types[0][price_windows][0][price]" value="25.00" />
        </form>
        <form id="cfs-form" data-event-form></form>
        <sessions-section></sessions-section>
        <button id="event-preview-button" type="button">Preview</button>
      </div>
      <div id="event-preview-modal-root"></div>
    </div>
  `;

  const pageRoot = document.querySelector('[data-event-page="add"]');
  pageRoot.querySelector('user-search-selector[field-name="hosts"]').selectedUsers = [
    {
      company: "Example",
      name: "Host User",
      photo_url: "/host.png",
      title: "Organizer",
      username: "host-user",
    },
  ];
  pageRoot.querySelector('user-search-selector[field-name="organizers"]').selectedUsers = [
    {
      name: "Organizer User",
      photo_url: "/organizer.png",
      user_id: "organizer-1",
      username: "organizer-user",
    },
    {
      user_id: "organizer-2",
      username: "username-only",
    },
  ];
  pageRoot.querySelector("speakers-selector").selectedSpeakers = [
    {
      featured: true,
      name: "Speaker User",
      username: "speaker-user",
    },
  ];
  pageRoot.querySelector("sponsors-section").selectedSponsors = [
    {
      level: "Gold",
      logo_url: "/sponsor.png",
      name: "Sponsor Co",
      website_url: "https://example.test",
    },
  ];
  pageRoot.querySelector("cohosts-selector").getPreviewCohosts = () => [
    {
      logo_url: "/cohost.png",
      name: "Co-host Group",
      status: "pending",
    },
  ];
  const sessionsSection = pageRoot.querySelector("sessions-section");
  sessionsSection.sessionKinds = [{ display_name: "Talk", session_kind_id: "talk" }];
  sessionsSection.sessions = [
    {
      kind: "talk",
      name: "Opening session",
      speakers: [{ name: "Session Speaker", username: "session-speaker" }],
    },
  ];

  return pageRoot;
};

describe("event preview", () => {
  useDashboardTestEnv({
    path: "/dashboard/group?tab=events",
    withSwal: true,
  });

  it("builds a preview payload from current form state and display context", () => {
    // Prepare page root for building a preview payload from current form state.
    const pageRoot = mountPreviewPage();

    // Prepare payload for building a preview payload from current form state.
    const payload = buildEventPreviewPayload(pageRoot);
    const context = JSON.parse(payload.get("preview_context"));

    // Verify builds a preview payload from current form state and display context.
    expect(payload.get("name")).to.equal("Draft Event");
    expect(payload.get("capacity")).to.equal(null);
    expect(payload.get("meetup_url")).to.equal(null);
    expect(payload.get("luma_url")).to.equal(null);
    expect(payload.get("payment_currency_code")).to.equal(null);
    expect(payload.get("cohost_group_ids[0]")).to.equal(null);
    expect(payload.get("cohost_group_ids_present")).to.equal(null);
    expect(payload.get("cohosts_revision")).to.equal(null);
    expect(payload.get("organizers_present")).to.equal(null);
    expect(payload.get("ticket_types[0][title]")).to.equal(null);
    expect(payload.get("ticket_types[0][price_windows][0][price]")).to.equal(null);
    expect(payload.get("starts_at")).to.equal("2026-06-01T18:30:00");
    expect(payload.get("timezone")).to.equal("PDT");
    expect(payload.get("sessions[0][starts_at]")).to.equal("2026-06-01T19:00:00");
    expect(context.kind_label).to.equal("Hybrid");
    expect(context.category_label).to.equal("Meetup");
    expect(context.community.display_name).to.equal("Test Community");
    expect(context.group.name).to.equal("Test Group");
    expect(context.cohosts).to.deep.equal([
      {
        logo_url: "/cohost.png",
        name: "Co-host Group",
        status: "pending",
      },
    ]);
    expect(context.hosts[0].name).to.equal("Host User");
    expect(context.organizers).to.deep.equal([
      { name: "Organizer User", photo_url: "/organizer.png", username: "organizer-user" },
      { username: "username-only" },
    ]);
    expect(context.speakers[0].featured).to.equal(true);
    expect(context.sponsors[0].name).to.equal("Sponsor Co");
    expect(context.sessions[0].kind_label).to.equal("Talk");
    expect(context.sessions[0].speakers[0].name).to.equal("Session Speaker");
  });

  it("resolves session labels into preview names and colors", () => {
    // Prepare a page whose session uses named, missing, and blank labels.
    const pageRoot = mountPreviewPage();
    const sessionsSection = pageRoot.querySelector("sessions-section");
    sessionsSection.labels = [
      { color: "#bfdbfe", event_label_id: "label-1", name: "Backend" },
      { color: "#fecaca", event_label_id: "label-2", name: " " },
    ];
    sessionsSection.sessions = [
      { kind: "talk", label_ids: ["label-1", "label-2", "missing"], name: "Opening session" },
      { kind: "talk", name: "Closing session" },
    ];

    // Build the preview context.
    const context = JSON.parse(buildEventPreviewPayload(pageRoot).get("preview_context"));

    // Verify only named labels are sent, without ids.
    expect(context.sessions[0].labels).to.deep.equal([{ color: "#bfdbfe", name: "Backend" }]);
    expect(context.sessions[1].labels).to.equal(undefined);
  });

  it("sends the dark mode images of the community, group and co-hosts", () => {
    // Prepare a page whose community, group and co-host have dark mode images.
    const pageRoot = mountPreviewPage();
    Object.assign(document.getElementById("dashboard-content").dataset, {
      communityBannerDarkUrl: "/community-banner-dark.png",
      communityLogoDarkUrl: "/community-dark.svg",
    });
    Object.assign(pageRoot.dataset, {
      groupBannerDarkUrl: "/group-banner-dark.png",
      groupLogoDarkUrl: " /group-dark.svg ",
    });
    pageRoot.querySelector("cohosts-selector").getPreviewCohosts = () => [
      {
        logo_dark_url: "/cohost-dark.png",
        logo_url: "/cohost.png",
        name: "Co-host Group",
        status: "pending",
      },
    ];

    // Build the preview context.
    const context = JSON.parse(buildEventPreviewPayload(pageRoot).get("preview_context"));

    // Verify every dark image reaches the context next to its light image.
    expect(context.community.banner_dark_url).to.equal("/community-banner-dark.png");
    expect(context.community.banner_url).to.equal("/community-banner.png");
    expect(context.community.logo_dark_url).to.equal("/community-dark.svg");
    expect(context.group.banner_dark_url).to.equal("/group-banner-dark.png");
    expect(context.group.logo_dark_url).to.equal("/group-dark.svg");
    expect(context.cohosts).to.deep.equal([
      {
        logo_dark_url: "/cohost-dark.png",
        logo_url: "/cohost.png",
        name: "Co-host Group",
        status: "pending",
      },
    ]);
  });

  it("omits empty dark mode images from the preview context", () => {
    // Prepare a page whose dark mode image attributes are empty.
    const pageRoot = mountPreviewPage();
    Object.assign(pageRoot.dataset, {
      communityBannerDarkUrl: "",
      communityLogoDarkUrl: "",
      groupBannerDarkUrl: "",
      groupLogoDarkUrl: "",
    });

    // Build the preview context.
    const context = JSON.parse(buildEventPreviewPayload(pageRoot).get("preview_context"));

    // Verify no dark key is sent.
    expect(context.community).to.not.have.any.keys("banner_dark_url", "logo_dark_url");
    expect(context.group).to.not.have.any.keys("banner_dark_url", "logo_dark_url");
  });

  it("keeps preview co-host context empty when the selector is missing", () => {
    // Render the preview page without the co-hosts form.
    const pageRoot = mountPreviewPage();
    pageRoot.querySelector("#cohosts-form").remove();

    // Build the preview payload.
    const payload = buildEventPreviewPayload(pageRoot);
    const context = JSON.parse(payload.get("preview_context"));

    // Verify the co-hosts context is empty.
    expect(context.cohosts).to.deep.equal([]);
  });

  it("omits unsafe social links from the preview modal", () => {
    // Prepare preview state with one valid and one unsafe social URL.
    const pageRoot = mountPreviewPage();
    pageRoot.querySelector('[name="luma_url"]').value = "javascript:alert(1)";
    const modalRoot = document.getElementById("event-preview-modal-root");

    // Open preview markup containing the social-links region.
    openEventPreviewModal(
      modalRoot,
      `<div id="event-preview-modal">
        <div data-event-preview-social-links>
          <div data-event-preview-social-links-list></div>
        </div>
        <button type="button" data-event-preview-close>Close</button>
      </div>`,
      pageRoot,
    );

    // Verify valid links remain while the unsafe link is omitted.
    expect(modalRoot.querySelector('[title="Meetup"]')?.getAttribute("href")).to.equal(
      "https://meetup.example/events/draft",
    );
    expect(modalRoot.querySelector('[title="Luma"]')).to.equal(null);

    // Close the modal to restore page state.
    modalRoot.querySelector("[data-event-preview-close]").click();
  });

  it("posts the preview payload and opens the returned modal", async () => {
    // Prepare page root for posting the preview payload and opens the returned.
    const pageRoot = mountPreviewPage();
    const fetchMock = mockFetch({
      impl: async () =>
        new Response(
          `<div id="event-preview-modal" data-event-preview-modal>
            <div data-event-preview-social-links class="hidden md:flex">
              <div data-event-preview-social-links-list></div>
            </div>
            <div data-event-preview-social-links class="hidden mt-4 md:hidden">
              <div data-event-preview-social-links-list></div>
            </div>
            <button type="button" data-event-preview-close>Close</button>
          </div>`,
          {
            headers: { "Content-Type": "text/html" },
            status: 200,
          },
        ),
    });

    // Assert the page root.
    try {
      expect(pageRoot.querySelector("#event-preview-modal-root")).to.equal(null);

      // Initialize event preview behavior.
      initializeEventPreview({
        pageRoot,
      });
      pageRoot.querySelector("#event-preview-button").click();
      await waitForMicrotask();
      await waitForMicrotask();

      // Posting the preview payload opens the returned modal.
      expect(fetchMock.calls).to.have.length(1);
      expect(fetchMock.calls[0][0]).to.equal("/dashboard/group/events/preview");
      expect(fetchMock.calls[0][1].method).to.equal("POST");
      expect(fetchMock.calls[0][1].body.get("name")).to.equal("Draft Event");
      expect(document.querySelector("#event-preview-modal")).to.not.equal(null);
      expect(document.querySelector('[title="Meetup"]')?.getAttribute("href")).to.equal(
        "https://meetup.example/events/draft",
      );
      expect(document.querySelector('[title="Luma"]')?.getAttribute("href")).to.equal(
        "https://luma.example/draft",
      );
      const socialContainers = [...document.querySelectorAll("[data-event-preview-social-links]")];
      expect(socialContainers[0].classList.contains("hidden")).to.equal(true);
      expect(socialContainers[1].classList.contains("hidden")).to.equal(false);
      expect(document.body.dataset.modalOpenCount).to.equal("1");

      // The preview modal receives the returned markup.
      document.querySelector("[data-event-preview-close]").click();

      // The returned modal is marked as open.
      expect(document.querySelector("#event-preview-modal")).to.equal(null);
      expect(document.body.dataset.modalOpenCount).to.equal("0");
    } finally {
      fetchMock.restore();
    }
  });

  it("does not render a login page response inside the preview modal", async () => {
    // Prepare page root for a preview response that returned the login page.
    const pageRoot = mountPreviewPage();
    const loginResponse = new Response(`<main><h1>Log In</h1></main>`, {
      headers: { "Content-Type": "text/html" },
      status: 200,
    });
    Object.defineProperty(loginResponse, "url", {
      value: "http://localhost/log-in?next_url=%2Fdashboard%2Fgroup%3Ftab%3Devents",
    });
    const fetchMock = mockFetch({ response: loginResponse });

    try {
      // Initialize event preview behavior.
      initializeEventPreview({ pageRoot });
      pageRoot.querySelector("#event-preview-button").click();
      await waitForMicrotask();
      await waitForMicrotask();

      // Verify the login page was not rendered inside the preview modal.
      expect(fetchMock.calls).to.have.length(1);
      expect(document.querySelector("#event-preview-modal")).to.equal(null);
      expect(document.querySelector("#event-preview-modal-root").innerHTML).to.equal("");
    } finally {
      fetchMock.restore();
    }
  });

  it("renders event tags with the shared dashboard badge treatment", () => {
    // Prepare a preview page with a current event tag.
    const pageRoot = mountPreviewPage();
    const tagInput = document.createElement("input");
    tagInput.name = "tags";
    tagInput.value = "Accessibility";
    pageRoot.querySelector("#details-form").append(tagInput);
    const modalRoot = document.getElementById("event-preview-modal-root");

    // Open preview markup that supports the enhanced tags section.
    openEventPreviewModal(
      modalRoot,
      `<div id="event-preview-modal">
        <section class="hidden" data-event-preview-tags-section></section>
        <button type="button" data-event-preview-close>Close</button>
      </div>`,
      pageRoot,
    );

    // Verify preview tags use the compact uppercase badge foundation.
    const tagsSection = modalRoot.querySelector("[data-event-preview-tags-section]");
    const tagBadge = tagsSection.querySelector(".custom-badge");
    expect(tagsSection.classList.contains("hidden")).to.equal(false);
    expect(tagBadge.textContent).to.equal("Accessibility");

    modalRoot.querySelector("[data-event-preview-close]").click();
  });

  it("shows the test badge in the preview modal when test event is enabled", () => {
    // Prepare page root for showing the test badge in the preview modal when test.
    const pageRoot = mountPreviewPage({ testEvent: true });
    const modalRoot = document.getElementById("event-preview-modal-root");

    // Verify shows the test badge in the preview modal when test.
    openEventPreviewModal(
      modalRoot,
      `<div id="event-preview-modal">
        <div class="flex flex-wrap items-center gap-1.5">
          <span class="custom-badge">Hybrid</span>
          <span class="custom-badge hidden bg-amber-100 border-amber-800 text-amber-800"
                data-event-preview-test-badge>Test</span>
        </div>
        <button type="button" data-event-preview-close>Close</button>
      </div>`,
      pageRoot,
    );

    // Read the preview modal after rendering a test event.
    const testBadge = modalRoot.querySelector("[data-event-preview-test-badge]");
    expect(testBadge.classList.contains("hidden")).to.equal(false);
    expect(testBadge.textContent.trim()).to.equal("Test");

    // Verify shows the test badge in the preview modal.
    modalRoot.querySelector("[data-event-preview-close]").click();
  });

  it("includes has_ticket_types from the ticket types editor in preview context", () => {
    const pageRoot = mountPreviewPage();
    const editor = document.createElement("ticket-types-editor");
    editor.id = "ticket-types-ui";
    editor.hasConfiguredTicketTypes = () => false;
    pageRoot.querySelector("#payments-form").append(editor);

    const emptyContext = JSON.parse(buildEventPreviewPayload(pageRoot).get("preview_context"));
    expect(emptyContext.has_ticket_types).to.equal(false);

    editor.hasConfiguredTicketTypes = () => true;
    const populatedContext = JSON.parse(buildEventPreviewPayload(pageRoot).get("preview_context"));
    expect(populatedContext.has_ticket_types).to.equal(true);
  });
});
