import { html } from "lit";
import { ocgFetch } from "/static/js/common/fetch.js";
import { LitWrapper } from "/static/js/common/lit-wrapper.js";
import { computeUserInitials } from "/static/js/common/users/initials.js";
import {
  bindModalDismissListeners,
  closeModalBodyScroll,
  focusBottomSheet,
  isModalOverlayTarget,
  openModalBodyScroll,
  trapBottomSheetFocus,
} from "/static/js/common/modals/modal-lifecycle.js";
import { bindSheetGestures } from "/static/js/common/modals/sheet-gestures.js";
import { isEscapeEvent } from "/static/js/common/keyboard.js";
import { initializeBadgeArtwork } from "/static/js/common/media/badge-artwork.js";
import { renderTrustedHtml } from "/static/js/common/trusted-lit-html.js";
import { resolveUrl } from "/static/js/common/url-utils.js";
import "/static/js/common/media/logo-image.js";

/**
 * UserInfoModal displays detailed user information in a modal dialog.
 * Opens when user-chip components dispatch 'open-user-modal' events.
 *
 * Features:
 * - Shows user avatar, name, jobTitle, company, bio
 * - Displays social media links if available
 * - Keyboard navigation (Escape to close)
 * - Click outside to close
 * - ARIA attributes for accessibility
 */
export class UserInfoModal extends LitWrapper {
  static get properties() {
    return {
      _isOpen: { type: Boolean, state: true },
      _badges: { type: Array, state: true },
      _badgesState: { type: String, state: true },
      _userData: { type: Object, state: true },
    };
  }

  constructor() {
    super();
    this._isOpen = false;
    this._badges = [];
    this._badgesState = "idle";
    this._userData = null;
    this._badgesAbortController = null;
    this._badgesRequestId = 0;
    this._removeDismissListeners = null;
    this._removeSheetGestures = null;
    this._restoreSheetFocus = null;
    this._sheetOpener = null;
  }

  connectedCallback() {
    super.connectedCallback();
    this._handleKeydown = this._handleKeydown.bind(this);
    this._handleOutsideClick = this._handleOutsideClick.bind(this);
    this._handleOpenModal = this._handleOpenModal.bind(this);

    document.addEventListener("open-user-modal", this._handleOpenModal);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this._removeEventListeners();
    this._badgesRequestId += 1;
    this._badgesAbortController?.abort();
    this._isOpen = closeModalBodyScroll(this._isOpen);
    this._restoreSheetFocus = null;
    document.removeEventListener("open-user-modal", this._handleOpenModal);
  }

  /**
   * Binds the sheet gestures and moves focus in once Lit has rendered the panel.
   * Checks the held cleanup, not a change of _isOpen, because a second open event
   * while open releases them without changing _isOpen.
   */
  updated() {
    if (this._isOpen && !this._removeSheetGestures) {
      const panel = this.querySelector(".sheet-panel");
      this._removeSheetGestures = bindSheetGestures(panel, { onPageRestore: () => this._closeModal() });
      this._restoreSheetFocus ??= focusBottomSheet(panel, this._sheetOpener);
      this._sheetOpener = null;
    }
    if (this._badgesState === "ready") {
      initializeBadgeArtwork(this.renderRoot, { removePlaceholder: false });
    }
  }

  _handleOpenModal(event) {
    this._badgesAbortController?.abort();
    this._sheetOpener = event.target;
    this._userData = event.detail;
    this._badges = [];
    this._badgesState = "loading";
    this._isOpen = openModalBodyScroll(this._isOpen);
    this._removeEventListeners();
    this._removeDismissListeners = bindModalDismissListeners({
      onKeydown: this._handleKeydown,
      onOutsideClick: this._handleOutsideClick,
    });
    this._loadBadges();
  }

  _closeModal() {
    this._badgesRequestId += 1;
    this._badgesAbortController?.abort();
    this._isOpen = closeModalBodyScroll(this._isOpen);
    this._removeEventListeners();
    this._restoreSheetFocus?.();
    this._restoreSheetFocus = null;
  }

  async _loadBadges() {
    const requestId = ++this._badgesRequestId;
    const username = this._userData?.username;
    if (!username) {
      this._badgesState = "empty";
      return;
    }

    this._badgesAbortController = new AbortController();
    try {
      const response = await ocgFetch(`/users/${encodeURIComponent(username)}/badges`, {
        signal: this._badgesAbortController.signal,
      });
      if (!response.ok) {
        throw new Error("Badge profile request failed");
      }
      const badges = await response.json();
      if (requestId !== this._badgesRequestId) {
        return;
      }
      this._badges = Array.isArray(badges) ? badges : [];
      this._badgesState = this._badges.length ? "ready" : "empty";
    } catch (error) {
      if (error.name !== "AbortError" && requestId === this._badgesRequestId) {
        this._badges = [];
        this._badgesState = "error";
      }
    }
  }

  _removeEventListeners() {
    this._removeDismissListeners?.();
    this._removeDismissListeners = null;
    this._removeSheetGestures?.();
    this._removeSheetGestures = null;
  }

  _handleKeydown(event) {
    if (this._isOpen && isEscapeEvent(event)) {
      event.preventDefault();
      this._closeModal();
    }
    if (this._restoreSheetFocus) {
      trapBottomSheetFocus(event, this.querySelector(".sheet-panel"));
    }
  }

  _handleOutsideClick(event) {
    if (!this._isOpen) return;

    if (isModalOverlayTarget(event.target)) {
      this._closeModal();
    }
  }

  /**
   * Builds the ordered social links supported by the user info modal.
   * @returns {Array<{url: string, icon: string, label: string}>} Social links
   * @private
   */
  _getSocialLinks() {
    if (!this._userData) return [];

    return [
      {
        url: resolveUrl(this._userData.websiteUrl),
        icon: "website",
        label: "Website",
      },
      {
        url: resolveUrl(this._userData.linkedinUrl),
        icon: "linkedin",
        label: "LinkedIn",
      },
      {
        url: resolveUrl(this._userData.blueskyUrl),
        icon: "bluesky",
        label: "Bluesky",
      },
      {
        url: resolveUrl(this._userData.twitterUrl),
        icon: "twitter",
        label: "Twitter",
      },
      {
        url: resolveUrl(this._userData.facebookUrl),
        icon: "facebook",
        label: "Facebook",
      },
      {
        url: resolveUrl(this._userData.githubUrl),
        icon: "github",
        label: "GitHub",
      },
    ].filter((link) => link.url);
  }

  _hasProfileDetails(bio, socialLinks) {
    return Boolean(bio) || socialLinks.length > 0;
  }

  /**
   * Renders profile social links as icon buttons.
   * @param {Array<{url: string, icon: string, label: string}>} links - Links to render
   * @returns {TemplateResult|string} Social links template or empty string
   * @private
   */
  _renderSocialLinks(links) {
    if (links.length === 0) return "";

    return html`
      <div class="border-t border-stone-200 pt-6 mt-6">
        <div class="text-sm font-semibold text-stone-500 uppercase tracking-wide mb-4">Connect</div>
        <div class="flex flex-wrap gap-3">
          ${links.map(
            (link) => html`
              <a
                href=${link.url}
                target="_blank"
                rel="noopener noreferrer"
                class="group btn-secondary-anchor p-3 flex items-center justify-center phone:size-11 phone:p-0"
                title=${link.label}
                aria-label=${link.label}
              >
                <div
                  class="svg-icon size-6 bg-primary-fg group-hover:bg-on-primary transition-colors phone:size-5 icon-${link.icon}"
                ></div>
              </a>
            `,
          )}
        </div>
      </div>
    `;
  }

  /**
   * Renders profile badges with a divider when social links are absent.
   * @param {boolean} hasSocialLinks - Whether social links precede the badge section
   * @returns {TemplateResult|string} Badge section, status, or empty string
   * @private
   */
  _renderBadges(hasSocialLinks) {
    if (this._badgesState === "loading") {
      return html`<p class="sr-only" role="status">Loading profile badges</p>`;
    }
    if (this._badgesState === "error") {
      return html`<p class="mt-6 text-sm text-red-700" role="status">
        Profile badges are temporarily unavailable.
      </p>`;
    }
    if (this._badgesState !== "ready") {
      return "";
    }

    return html`
      <section
        class=${hasSocialLinks ? "mt-6" : "mt-6 border-t border-stone-200 pt-6"}
        aria-labelledby="profile-badges-title"
      >
        <h4
          id="profile-badges-title"
          class="mb-4 text-sm font-semibold uppercase tracking-wide text-stone-500"
        >
          Badges
        </h4>
        <ul class="flex flex-wrap gap-4">
          ${this._badges.map(
            (badge) => html`
              <li>
                <a
                  class="group relative inline-flex size-16 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-edge sm:size-24"
                  href=${`/badges/credentials/${badge.user_badge_id}`}
                  aria-label=${`View ${badge.snapshot.name} badge credential`}
                  aria-describedby=${`profile-badge-details-${badge.user_badge_id}`}
                >
                  <span class="relative block size-full overflow-hidden rounded-md" data-badge-artwork>
                    <span
                      class="absolute inset-0 flex items-center justify-center bg-stone-100"
                      data-badge-artwork-placeholder
                      aria-hidden="true"
                    >
                      <span class="svg-icon size-6 icon-certificate bg-stone-400 sm:size-8"></span>
                    </span>
                    <img
                      class="invisible relative size-full object-contain"
                      data-badge-artwork-image
                      src=${`/images/badges/${badge.snapshot.image_file_name}`}
                      alt=${`${badge.snapshot.name} badge artwork`}
                      width="96"
                      height="96"
                    />
                  </span>
                  <span
                    id=${`profile-badge-details-${badge.user_badge_id}`}
                    role="tooltip"
                    class="pointer-events-none invisible absolute bottom-full left-0 z-20 mb-2 w-72 max-w-[calc(100vw-3rem)] rounded-lg border border-stone-200 bg-raised p-4 text-left opacity-0 shadow-lg transition-opacity group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100"
                  >
                    <span class="block text-sm font-semibold text-stone-900">${badge.snapshot.name}</span>
                    <span class="mt-2 block text-xs font-medium text-stone-500">
                      <span>${badge.snapshot.issuer.group_name}</span>
                      ${
                        badge.snapshot.issuer.community_name
                          ? html`
                              <span aria-hidden="true"> · </span>
                              <span>${badge.snapshot.issuer.community_name}</span>
                            `
                          : ""
                      }
                    </span>
                    <span
                      class="absolute top-full left-6 size-3 -translate-y-1/2 rotate-45 border-r border-b border-stone-200 bg-raised sm:left-10"
                      aria-hidden="true"
                    ></span>
                  </span>
                </a>
              </li>
            `,
          )}
        </ul>
      </section>
    `;
  }

  _renderTitleCompany() {
    if (!this._userData) return "";

    const parts = [];
    if (this._userData.jobTitle) parts.push(this._userData.jobTitle);
    if (this._userData.company) parts.push(this._userData.company);

    if (parts.length === 0) return "";

    return html` <div class="mt-1 text-sm text-stone-600 sm:mt-2 sm:text-base">${parts.join(" at ")}</div> `;
  }

  /**
   * Renders the openprofile.dev link for one of its slots. The title row and one body
   * slot render, and CSS shows one of them: the title row, or the body slot on phones,
   * where the sheet's title row has no room for the link. On phones the link follows
   * the bio or the placeholder text, or stands in for the bio above the social links.
   * @param {"head"|"after-text"|"no-text"} slot - Slot that renders the link
   * @returns {TemplateResult|string} Link template or empty string
   * @private
   */
  _renderLinuxFoundationLink(slot) {
    const linuxFoundationUsername = this._userData?.provider?.linuxfoundation?.username?.trim();

    if (!linuxFoundationUsername) {
      return "";
    }

    const openProfileUrl = `https://openprofile.dev/profile/${encodeURIComponent(linuxFoundationUsername)}`;
    const slotClasses = slot === "head" ? "h-10 md:h-[30px] phone:hidden" : "pill-link";
    const link = html`
      <a
        href=${openProfileUrl}
        target="_blank"
        rel="noopener noreferrer"
        class="group btn-primary-outline-anchor inline-flex max-w-full items-center justify-center gap-2 ${slotClasses}"
      >
        <span>openprofile.dev</span>
        <div class="svg-icon size-3 icon-external-link"></div>
      </a>
    `;

    if (slot === "head") {
      return link;
    }

    return html`<div class="not-phone:hidden ${slot === "after-text" ? "mt-4" : ""}">${link}</div>`;
  }

  _renderProfilePlaceholder(bio, socialLinks) {
    if (this._hasProfileDetails(bio, socialLinks)) {
      return "";
    }

    return html`
      <div
        class="border-2 border-dashed border-stone-300 rounded-lg bg-stone-50 px-4 py-6 text-center sm:px-6 sm:py-8"
      >
        <div class="text-base text-stone-600 mb-3 sm:text-lg">Profile not completed</div>
        <p class="text-sm text-stone-600">This user hasn’t finished setting up their profile yet.</p>
        ${this._renderLinuxFoundationLink("after-text")}
      </div>
    `;
  }

  render() {
    if (!this._isOpen || !this._userData) {
      return html``;
    }

    const bio = this._userData.bio?.trim() || "";
    const initials = computeUserInitials(this._userData.name, this._userData.username, 2);
    const socialLinks = this._getSocialLinks();

    return html`
      <div
        class="fixed inset-0 z-1300 flex items-center justify-center overflow-y-auto overflow-x-hidden"
        role="dialog"
        aria-modal="true"
        aria-labelledby="user-info-modal-title"
      >
        <div
          class="modal-overlay absolute w-full h-full bg-stone-950 opacity-[0.35]"
          @click=${this._closeModal}
        ></div>

        <div class="modal-panel p-4 max-w-3xl phone:p-0">
          <div class="modal-card sheet-panel rounded-lg">
            <div
              class="sheet-head sheet-grab flex items-center justify-between gap-3 border-b border-stone-200 rounded-t p-5 sm:gap-4 sm:p-6 phone:py-0"
            >
              <h3
                id="user-info-modal-title"
                class="min-w-0 flex-1 truncate text-lg font-semibold leading-tight text-stone-900 sm:text-2xl"
              >
                <span class="sm:hidden phone:hidden">User</span>
                <span class="hidden sm:inline phone:inline">User Information</span>
              </h3>
              <div
                class="flex shrink-0 items-center gap-3 sm:gap-5 sm:pe-2 phone:ms-auto phone:gap-2 phone:pe-0"
              >
                ${this._renderLinuxFoundationLink("head")}
                <button
                  type="button"
                  class="group shrink-0 text-stone-400 bg-transparent hover:bg-stone-200 hover:text-stone-900 transition-colors rounded-lg text-sm w-10 h-10 inline-flex justify-center items-center"
                  @click=${this._closeModal}
                  aria-label="Close modal"
                >
                  <div
                    class="svg-icon w-6 h-6 bg-stone-500 group-hover:bg-stone-900 transition-colors icon-close"
                  ></div>
                </button>
              </div>
            </div>

            <div class="modal-body sheet-body p-6 sm:p-8 phone:p-3">
              <div
                class="mb-6 flex items-center gap-4 text-left sm:gap-6 phone:gap-3 phone:[&>logo-image>div]:size-18 phone:[&>logo-image>div>div]:text-2xl"
              >
                <logo-image
                  image-url=${this._userData.imageUrl || ""}
                  placeholder=${initials}
                  size="size-16 sm:size-24"
                  font-size="text-xl sm:text-3xl"
                ></logo-image>
                <div class="flex-1 min-w-0">
                  <div class="font-semibold text-lg leading-tight text-stone-900 sm:text-2xl">
                    ${this._userData.name || this._userData.username}
                  </div>
                  ${this._renderTitleCompany()}
                </div>
              </div>

              ${
                bio
                  ? html`
                      <div class="text-stone-700 text-base leading-relaxed">
                        ${
                          this._userData.bioIsHtml
                            ? html`<div class="markdown">${renderTrustedHtml(bio)}</div>`
                            : html`<div>${bio}</div>`
                        }
                      </div>
                      ${this._renderLinuxFoundationLink("after-text")}
                    `
                  : ""
              }
              ${!bio && socialLinks.length > 0 ? this._renderLinuxFoundationLink("no-text") : ""}
              ${this._renderProfilePlaceholder(bio, socialLinks)} ${this._renderSocialLinks(socialLinks)}
              ${this._renderBadges(socialLinks.length > 0)}
            </div>
          </div>
        </div>
      </div>
    `;
  }
}

customElements.define("user-info-modal", UserInfoModal);
