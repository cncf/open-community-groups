import { cleanupTemporaryUser, setupPasswordResetUser } from "../../data-graphs/users.js";

/**
 * Issues a live reset token to a temporary user the test owns and returns its reset password page
 * as a `loadPublicPage` row. The page is no `PUBLIC_PAGES` row because its path carries the token,
 * so each test builds its own; `owned` removes the user and the token after the test.
 * @param {{ track: (value: object, cleanup: (value: object) => void) => object }} owned - The
 *   `owned` fixture.
 * @returns {{
 *   landmarks: { siteFooter: number },
 *   name: string,
 *   path: string,
 *   ready: (page: import("@playwright/test").Page) => import("@playwright/test").Locator,
 * }}
 */
export const setupResetPasswordPage = (owned) => {
  const { resetPath } = owned.track(setupPasswordResetUser({ label: "reset" }), ({ userId }) =>
    cleanupTemporaryUser(userId),
  );

  return {
    // `common/base.html` skips the site footer on the reset password page.
    landmarks: { siteFooter: 0 },
    name: "reset password",
    path: resetPath,
    ready: (page) => page.getByRole("heading", { level: 1, name: "Reset Password" }),
  };
};
