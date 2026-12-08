import { expect, test, testAtBothWidths } from "../../fixtures.js";
import { ageEmailVerificationCode, deleteUserByUsername } from "../../data-graphs/users.js";
import { TEST_USER_CREDENTIALS } from "../../seed.js";
import {
  buildAuthUser,
  buildE2eUrl,
  logInWithSeededUser,
  navigateToPath,
  SAME_ORIGIN_HEADERS,
  waitForActionResponse,
} from "../../utils.js";
import {
  fillSignUpForm,
  logInWithEmail,
  readUserIdByUsername,
  signUpWithEmail,
  waitForEmailVerificationCode,
  waitForPasswordResetPath,
} from "./helpers.js";

const USER_DASHBOARD_EVENTS_PATH = "/dashboard/user?tab=events";

test.describe("authentication", () => {
  test("login and sign-up preserve the requested destination and form contracts", async ({ page }) => {
    // Define the protected destination carried between authentication pages.
    const nextUrl = "/dashboard/user?tab=events";

    // Load login with a return destination.
    await navigateToPath(page, `/log-in?next_url=${encodeURIComponent(nextUrl)}`);

    // Find the login form and verify its browser-facing contract. The server
    // stores the sanitized next url percent-encoded, so expect that form.
    const encodedNextUrl = encodeURIComponent(nextUrl);
    const loginForm = page.getByRole("form", { name: "Log In" });
    await expect(loginForm).toHaveAttribute("action", `/log-in?next_url=${encodedNextUrl}`);
    await expect(loginForm.getByLabel("Username")).toHaveAttribute("name", "username");
    await expect(loginForm.getByLabel("Password")).toHaveAttribute("name", "password");
    await expect(loginForm.getByLabel("Username")).toHaveAttribute("autocomplete", "username");
    await expect(loginForm.getByLabel("Username")).toHaveAttribute("required", "");
    await expect(loginForm.getByRole("textbox", { name: "Password required" })).toHaveAttribute(
      "autocomplete",
      "current-password",
    );
    await loginForm.getByLabel("Username").focus();
    await page.keyboard.press("Tab");
    await expect(loginForm.getByRole("textbox", { name: "Password required" })).toBeFocused();
    await expect(page.getByRole("link", { name: "Sign up" })).toHaveAttribute(
      "href",
      `/sign-up?next_url=${encodeURIComponent(nextUrl)}`,
    );

    // Verify enabled external providers preserve the same destination.
    for (const providerName of ["GitHub", "Linux Foundation SSO"]) {
      const providerLink = page.getByRole("link", { name: providerName });

      if ((await providerLink.count()) > 0) {
        await expect(providerLink).toHaveAttribute(
          "href",
          new RegExp(`next_url=${encodeURIComponent(nextUrl)}`),
        );
      }
    }

    // Move to sign-up and verify its form contract and return link.
    await page.getByRole("link", { name: "Sign up" }).click();
    await expect(page).toHaveURL(new RegExp(`/sign-up\\?next_url=${encodeURIComponent(nextUrl)}`));
    await expect(page.getByRole("heading", { name: "Sign Up" })).toBeVisible();
    await expect(page.getByLabel("Full Name")).toHaveAttribute("autocomplete", "name");
    await expect(page.getByLabel("Email Address")).toHaveAttribute("type", "email");
    await expect(page.getByRole("textbox", { name: "Password required", exact: true })).toHaveAttribute(
      "autocomplete",
      "new-password",
    );
    await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
      "href",
      `/log-in?next_url=${encodedNextUrl}`,
    );
  });

  test("browser validation blocks empty and mismatched sign-up forms", async ({ page }) => {
    // Build a unique user so client-side validation can be exercised safely.
    const user = buildAuthUser();

    // Load sign-up and submit the untouched form.
    await navigateToPath(page, "/sign-up");
    await page.getByRole("button", { name: "Create Account" }).click();
    await expect(page.getByLabel("Full Name")).toBeFocused();
    await expect(page).toHaveURL(/\/sign-up$/);

    // Fill the required fields with mismatched passwords and submit again.
    await page.getByLabel("Full Name").fill(user.name);
    await page.getByLabel("Email Address").fill(user.email);
    await page.getByLabel("Username").fill(user.username);
    await page.getByRole("textbox", { name: "Password required", exact: true }).fill(user.password);
    const confirmation = page.getByRole("textbox", {
      name: "Confirm Password required",
    });
    await confirmation.fill("Different123!");
    await page.getByRole("button", { name: "Create Account" }).click();

    // Verify the invalid form focuses and explains the mismatched field.
    await expect(confirmation).toBeFocused();
    await expect(confirmation).toHaveJSProperty("validationMessage", "Passwords do not match");
    await expect(page).toHaveURL(/\/sign-up$/);
  });

  test("duplicate email sign-ups show a safe recovery error", async ({ page }) => {
    // Reuse a seeded email; duplicate usernames are auto-suffixed by the
    // server, so only the email uniqueness conflict fails the sign-up.
    const user = {
      ...buildAuthUser(),
      email: "e2e-member-1@example.com",
    };

    // Submit the duplicate account through the public sign-up form.
    await navigateToPath(page, "/sign-up");
    await fillSignUpForm(page, user);
    await page.getByRole("button", { name: "Create Account" }).click();

    // Verify uniqueness failures stay on sign-up and avoid exposing account details.
    await expect(page).toHaveURL(/\/sign-up$/);
    await expect(
      page.getByText("Something went wrong while signing up. Please try again later.", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "Sign Up" })).toBeVisible();
    await expect(page.locator("body")).not.toContainText("e2e-member-1@example.com");
  });

  test("invalid credentials preserve the login page and show recovery copy", async ({ page }) => {
    // Load login and submit credentials that cannot authenticate.
    await navigateToPath(page, "/log-in");
    await page.getByLabel("Username").fill("missing-e2e-user");
    await page.getByRole("textbox", { name: "Password required" }).fill("Password123!");
    await page.getByRole("button", { name: "Sign In" }).click();

    // Verify the user remains on login and receives recovery guidance. The
    // server renders a fresh form, so the username field is not preserved.
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(page.getByText(/Invalid credentials/)).toContainText(
      "Please make sure you have verified your email address.",
    );
  });

  test("invalid verification links explain expiry and return to login", async ({ page }) => {
    // Load email verification with an invalid token.
    await navigateToPath(page, "/verify-email/aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa");

    // Verify the failure redirects to login and explains token expiry.
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(
      page.getByText(
        "Error verifying email (links are only valid for 24 hours). You can request a new verification email below.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
  });

  test("authentication forms remain usable on mobile @mobile", async ({ page }) => {
    // Load sign-up using the mobile project viewport.
    await navigateToPath(page, "/sign-up");

    // Verify the complete form remains reachable within the viewport.
    await expect(page.getByRole("heading", { name: "Sign Up" })).toBeVisible();
    await expect(page.getByLabel("Full Name")).toBeInViewport();
    await expect(page.getByLabel("Email Address")).toBeInViewport();
    await page.getByLabel("Email Address").scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Create Account" }).scrollIntoViewIfNeeded();
    await expect(page.getByRole("button", { name: "Create Account" })).toBeInViewport();
  });

  test("forgot-password request is reachable from login on mobile @mobile", async ({ page }) => {
    // Follow the forgot-password link from the phone login form.
    await navigateToPath(page, "/log-in");
    const forgotPasswordLink = page.getByRole("link", { name: "Forgot password?" });
    await expect(forgotPasswordLink).toBeInViewport();
    await forgotPasswordLink.click();
    await expect(page).toHaveURL(/\/forgot-password$/);

    // Verify the whole form fits the phone viewport without scrolling.
    const form = page.getByRole("form", { name: "Forgot Password" });
    const emailField = form.getByLabel("Email Address");
    const sendButton = form.getByRole("button", { name: "Send Reset Link" });
    await expect(emailField).toBeInViewport({ ratio: 1 });
    await expect(sendButton).toBeInViewport({ ratio: 1 });

    // Request a reset for an address no account uses, which writes nothing.
    await emailField.fill(buildAuthUser().email);
    await waitForActionResponse(page, () => sendButton.click(), {
      method: "POST",
      pathname: "/forgot-password",
      settle: false,
      status: 303,
    });

    // Verify the generic confirmation shows on the login page.
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(
      page.getByText(
        "If an eligible account matches that email address, we've sent password reset instructions.",
        { exact: true },
      ),
    ).toBeInViewport();
  });

  test("verification resend issues a new code from the login disclosure on mobile @mobile", async ({
    notifications,
    owned,
    page,
  }) => {
    // Sign up an unverified user and age its code past the resend cooldown.
    const user = buildAuthUser();
    owned.defer(() => deleteUserByUsername(user.username));
    await signUpWithEmail(page, user);
    const userId = readUserIdByUsername(user.username);
    const initialCode = await waitForEmailVerificationCode(user.email);
    ageEmailVerificationCode(user.email);

    // Open the resend disclosure at the end of the phone login form.
    await navigateToPath(page, "/log-in");
    const resendForm = page.getByRole("form", { name: "Resend verification email" });
    await expect(resendForm).toBeHidden();
    await page.getByText("Didn't receive your verification email?", { exact: true }).click();

    // Fill and submit the revealed form, which ends below the fold; the actions scroll it into
    // view and fail if anything covers it.
    const emailField = resendForm.getByLabel("Email Address");
    const resendButton = resendForm.getByRole("button", { name: "Resend Verification Email" });
    await expect(emailField).toBeVisible();
    await emailField.fill(user.email);
    await waitForActionResponse(page, () => resendButton.click(), {
      method: "POST",
      pathname: "/resend-verification",
      settle: false,
      status: 303,
    });

    // Verify the confirmation and that the code was replaced.
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(
      page.getByText(
        "If an unverified account matches that email address, we've sent a new verification email.",
        { exact: true },
      ),
    ).toBeVisible();
    await expect.poll(() => waitForEmailVerificationCode(user.email)).not.toBe(initialCode);
    notifications.expectNew([
      { kind: "email-verification", userIds: [userId] },
      { kind: "email-verification", userIds: [userId] },
    ]);
  });

  test("email sign up requires verification before log in", async ({ notifications, owned, page }) => {
    // Create a unique email user for the verification-gated login flow.
    const user = buildAuthUser();
    owned.defer(() => deleteUserByUsername(user.username));

    // Complete the sign-up flow for the test user and assert verification fan-out.
    await signUpWithEmail(page, user);
    const userId = readUserIdByUsername(user.username);
    expect(userId).not.toBeNull();
    notifications.expectNew([
      {
        kind: "email-verification",
        userIds: [userId],
      },
    ]);
    await logInWithEmail(page, user);

    // Verify email sign up requires verification before log in.
    await expect(page).toHaveURL(/\/log-in/);
    await expect(page.getByRole("button", { name: "Sign In" })).toBeVisible();
  });

  test("email sign up can verify and then log in", async ({ owned, page }) => {
    // Create a unique email user for the verification flow.
    const user = buildAuthUser();
    owned.defer(() => deleteUserByUsername(user.username));

    // Complete the sign-up flow for the test user.
    await signUpWithEmail(page, user);

    // Use the email verification code from the test inbox.
    const verificationCode = await waitForEmailVerificationCode(user.email);

    // Open the email verification link.
    await navigateToPath(page, `/verify-email/${verificationCode}`);

    // Verify email sign up can verify and then log in.
    await expect(page).toHaveURL(/\/log-in/);
    await expect(
      page.getByText("Email verified successfully. You can now log in using your credentials."),
    ).toBeVisible();

    // Open the protected events page.
    await navigateToPath(page, USER_DASHBOARD_EVENTS_PATH);

    // Assert that the browser lands on the right URL.
    await expect(page).toHaveURL(/\/log-in\?next_url=/);

    // Log in with the email user.
    await Promise.all([
      page.waitForURL((url) => url.pathname === "/dashboard/user"),
      logInWithEmail(page, user),
    ]);

    // Assert that the browser lands on the right URL.
    await expect(page).toHaveURL(
      (url) => url.pathname === "/dashboard/user" && url.searchParams.get("tab") === "events",
    );
    await expect(page.locator("#dashboard-content")).toBeVisible();
  });

  test("used verification links cannot be replayed", async ({ owned, page }) => {
    // Create a unique email user for the replay verification flow.
    const user = buildAuthUser();
    owned.defer(() => deleteUserByUsername(user.username));

    // Complete the sign-up flow for the test user.
    await signUpWithEmail(page, user);

    // Use the email verification code from the test inbox.
    const verificationCode = await waitForEmailVerificationCode(user.email);

    // Consume the verification link once and confirm it succeeds.
    await navigateToPath(page, `/verify-email/${verificationCode}`);
    await expect(page).toHaveURL(/\/log-in/);
    await expect(
      page.getByText("Email verified successfully. You can now log in using your credentials."),
    ).toBeVisible();

    // Reuse the consumed verification link and verify it is rejected.
    await navigateToPath(page, `/verify-email/${verificationCode}`);
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(
      page.getByText(
        "Error verifying email (links are only valid for 24 hours). You can request a new verification email below.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();
  });

  test("seeded user can log in and is redirected to the requested page @smoke", async ({ page }) => {
    // Open a protected page to capture the redirect target.
    await navigateToPath(page, USER_DASHBOARD_EVENTS_PATH);

    // Verify seeded user can log in and is redirected to the requested page.
    await expect(page).toHaveURL(/\/log-in\?next_url=/);
    expect(page.url()).toContain(encodeURIComponent(USER_DASHBOARD_EVENTS_PATH));

    // Log in with the email user.
    await Promise.all([
      page.waitForURL((url) => url.pathname === "/dashboard/user"),
      logInWithEmail(page, TEST_USER_CREDENTIALS.member1),
    ]);

    // Assert that the browser lands on the right URL.
    await expect(page).toHaveURL(
      (url) => url.pathname === "/dashboard/user" && url.searchParams.get("tab") === "events",
    );
    await expect(page.locator("#dashboard-content").getByText("My Events", { exact: true })).toBeVisible();
  });

  test("login ignores an off-site backslash next_url", async ({ request }) => {
    // Browsers treat a backslash as "/", so this destination would leave the site.
    const nextUrl = "/\\evil.example";

    // Log in with a seeded user and keep the redirect response.
    const response = await request.post(buildE2eUrl(`/log-in?next_url=${encodeURIComponent(nextUrl)}`), {
      form: TEST_USER_CREDENTIALS.member1,
      headers: SAME_ORIGIN_HEADERS,
      maxRedirects: 0,
    });

    // Verify the redirect falls back to the same-origin home page.
    const baseUrl = new URL(buildE2eUrl("/"));
    const location = new URL(response.headers().location, baseUrl);
    expect(response.status()).toBe(303);
    expect(location.origin).toBe(baseUrl.origin);
    expect(location.pathname).toBe("/");
  });

  test("logged in user can log out from the header menu @smoke", async ({ page }) => {
    // Log in with a seeded member before using the header menu.
    await logInWithSeededUser(page, TEST_USER_CREDENTIALS.member1);

    // Find the user menu button.
    const userMenuButton = page.locator('#user-dropdown-button[data-logged-in="true"]');

    // Verify logged in user can log out from the header menu.
    await expect(userMenuButton).toBeVisible();
    await userMenuButton.click();

    // Find the Log out control.
    const logOutButton = page.getByRole("menuitem", { name: "Log out" });
    await expect(logOutButton).toBeVisible();

    // Submit a native POST and wait for full-page navigation.
    await Promise.all([page.waitForURL(/\/log-in/), logOutButton.click()]);

    // Assert that Log In replaces the main document rather than the menu.
    await expect(page.locator("main#main-content").getByRole("heading", { name: "Log In" })).toBeVisible();

    // Verify the session no longer grants access to protected pages.
    await navigateToPath(page, USER_DASHBOARD_EVENTS_PATH);
    await expect(page).toHaveURL(/\/log-in\?next_url=/);
    await expect(page.getByRole("heading", { name: "Log In" })).toBeVisible();
  });

  test("password reset completes end to end, invalidates active sessions, and rejects replay", async ({
    browser,
    notifications,
    owned,
    page,
    request,
  }) => {
    // Create and verify a unique email user for the password reset lifecycle.
    const user = buildAuthUser();
    const updatedPassword = "ResetPassword456!";
    owned.defer(() => deleteUserByUsername(user.username));

    await signUpWithEmail(page, user);
    const userId = readUserIdByUsername(user.username);
    expect(userId).not.toBeNull();
    const verificationCode = await waitForEmailVerificationCode(user.email);
    await navigateToPath(page, `/verify-email/${verificationCode}`);
    await expect(page).toHaveURL(/\/log-in/);

    // Establish an active authenticated session in a second browser context.
    const activeSessionContext = await browser.newContext();
    const activeSessionPage = await activeSessionContext.newPage();
    try {
      await navigateToPath(activeSessionPage, "/log-in");
      await Promise.all([
        activeSessionPage.waitForURL((url) => url.pathname === "/"),
        logInWithEmail(activeSessionPage, user),
      ]);
      await navigateToPath(activeSessionPage, USER_DASHBOARD_EVENTS_PATH);
      await expect(activeSessionPage.locator("#dashboard-content")).toBeVisible();

      // Open forgot-password from login and submit the user's email address.
      await navigateToPath(page, "/log-in");
      await page.getByRole("link", { name: "Forgot password?" }).click();
      await expect(page).toHaveURL(/\/forgot-password$/);
      await expect(page.getByRole("heading", { name: "Forgot Password" })).toBeVisible();
      await page.getByLabel("Email Address").fill(user.email);
      await page.getByRole("button", { name: "Send Reset Link" }).click();

      // Confirm generic confirmation copy and queued password-reset notification.
      await expect(page).toHaveURL(/\/log-in$/);
      await expect(
        page.getByText(
          "If an eligible account matches that email address, we've sent password reset instructions.",
          { exact: true },
        ),
      ).toBeVisible();
      notifications.expectNew([
        {
          kind: "email-verification",
          userIds: [userId],
        },
        {
          kind: "password-reset",
          userIds: [userId],
        },
      ]);

      // Read the queued reset link and verify an immediate retry hits the 2-minute cooldown.
      const resetPath = await waitForPasswordResetPath(user.email);
      await navigateToPath(page, "/forgot-password");
      await page.getByLabel("Email Address").fill(user.email);
      await page.getByRole("button", { name: "Send Reset Link" }).click();
      await expect(page).toHaveURL(/\/log-in$/);
      expect(await waitForPasswordResetPath(user.email)).toBe(resetPath);

      // Verify GET /reset-password/{token} emits strict cache and referrer protection headers.
      const resetPageResponse = await request.get(buildE2eUrl(resetPath), { maxRedirects: 0 });
      expect(resetPageResponse.status()).toBe(200);
      expect(resetPageResponse.headers()["cache-control"]).toBe("no-store");
      expect(resetPageResponse.headers()["referrer-policy"]).toBe("no-referrer, strict-origin");

      // Open the reset page, verify clicking Explore performs a full document navigation
      // (no hx-boosted header), sends only the bare origin as Referer, and does not leave
      // the token in HTMX sessionStorage.
      await navigateToPath(page, resetPath);
      await expect(page.getByRole("heading", { name: "Reset Password" })).toBeVisible();
      const exploreResponse = await waitForActionResponse(
        page,
        () => page.getByRole("link", { name: "Explore", exact: true }).click(),
        { method: "GET", pathname: "/explore", settle: false, status: 200 },
      );
      const exploreHeaders = await exploreResponse.request().allHeaders();
      expect(exploreResponse.request().isNavigationRequest()).toBe(true);
      expect(exploreHeaders["hx-boosted"]).toBeUndefined();
      expect(exploreHeaders.referer).toBe(`${SAME_ORIGIN_HEADERS.Origin}/`);
      await expect(page).toHaveURL(/\/explore/);
      const sessionStorageDump = await page.evaluate(() => JSON.stringify(Object.entries(sessionStorage)));
      expect(sessionStorageDump).not.toContain(resetPath);

      // Return to the reset page, verify client-side mismatch validation, then set the new password.
      await navigateToPath(page, resetPath);
      await expect(page.getByRole("heading", { name: "Reset Password" })).toBeVisible();
      await page.getByLabel("New Password").fill(updatedPassword);
      const confirmation = page.getByLabel("Confirm Password");
      await confirmation.fill("DifferentPassword789!");
      await page.getByRole("button", { name: "Reset Password" }).click();
      await expect(confirmation).toBeFocused();
      await expect(confirmation).toHaveJSProperty("validationMessage", "Passwords do not match");

      await confirmation.fill(updatedPassword);
      const resetSubmitResponse = await waitForActionResponse(
        page,
        () => page.getByRole("button", { name: "Reset Password" }).click(),
        { method: "POST", pathname: resetPath, settle: false, status: 303 },
      );
      const resetSubmitHeaders = await resetSubmitResponse.request().allHeaders();
      expect(resetSubmitHeaders.origin).toBe(SAME_ORIGIN_HEADERS.Origin);
      expect(resetSubmitHeaders.referer).toBe(`${SAME_ORIGIN_HEADERS.Origin}/`);
      await expect(page).toHaveURL(/\/log-in$/);
      await expect(
        page.getByText("Your password has been reset. You can now log in with your new password.", {
          exact: true,
        }),
      ).toBeVisible();

      // Verify the previously active session was invalidated by auth_hash rotation.
      await navigateToPath(activeSessionPage, USER_DASHBOARD_EVENTS_PATH);
      await expect(activeSessionPage).toHaveURL(/\/log-in\?next_url=/);

      // Verify the old password is rejected and the new password logs in.
      await logInWithEmail(page, user);
      await expect(page).toHaveURL(/\/log-in$/);
      await expect(page.getByText(/Invalid credentials/)).toBeVisible();

      await Promise.all([
        page.waitForURL((url) => url.pathname === "/"),
        logInWithEmail(page, { ...user, password: updatedPassword }),
      ]);

      // Verify replaying the consumed reset link redirects to forgot-password with strict headers.
      const replayResponse = await request.get(buildE2eUrl(resetPath), { maxRedirects: 0 });
      expect(replayResponse.status()).toBe(303);
      expect(replayResponse.headers().location).toBe("/forgot-password");
      expect(replayResponse.headers()["cache-control"]).toBe("no-store");
      expect(replayResponse.headers()["referrer-policy"]).toBe("no-referrer, strict-origin");
    } finally {
      await activeSessionContext.close();
    }
  });

  testAtBothWidths(
    "password reset page allows login and logout from the user menu @smoke",
    async ({ owned, page }) => {
      // Create a verified email user and issue a valid password reset link.
      const user = buildAuthUser();
      owned.defer(() => deleteUserByUsername(user.username));

      await signUpWithEmail(page, user);
      const verificationCode = await waitForEmailVerificationCode(user.email);
      await navigateToPath(page, `/verify-email/${verificationCode}`);
      await expect(page).toHaveURL(/\/log-in/);

      await navigateToPath(page, "/forgot-password");
      await page.getByLabel("Email Address").fill(user.email);
      await page.getByRole("button", { name: "Send Reset Link" }).click();
      await expect(page).toHaveURL(/\/log-in$/);
      const resetPath = await waitForPasswordResetPath(user.email);

      // Opening a trailing-slash reset link redirects away from the reset-password path.
      await navigateToPath(page, `${resetPath}/`);
      await expect(page).toHaveURL(/\/forgot-password$/);

      // Open the reset page as a guest, navigate to Log in from the user menu, and sign in.
      // The click must trigger a full document navigation so the reset-password document is replaced.
      await navigateToPath(page, resetPath);
      await expect(page.getByRole("heading", { name: "Reset Password" })).toBeVisible();
      await page.locator('#user-dropdown-button[data-logged-in="false"]').click();
      const logInResponse = await waitForActionResponse(
        page,
        () => page.getByRole("menuitem", { name: "Log in" }).click(),
        { method: "GET", pathname: "/log-in", settle: false, status: 200 },
      );
      const logInHeaders = await logInResponse.request().allHeaders();
      expect(logInResponse.request().isNavigationRequest()).toBe(true);
      expect(logInHeaders["hx-boosted"]).toBeUndefined();
      expect(logInHeaders.referer).toBe(`${SAME_ORIGIN_HEADERS.Origin}/`);
      await expect(page).toHaveURL(/\/log-in$/);
      await Promise.all([page.waitForURL((url) => url.pathname === "/"), logInWithEmail(page, user)]);

      // Reopen the reset page while signed in and log out from the user menu.
      await navigateToPath(page, resetPath);
      await expect(page.getByRole("heading", { name: "Reset Password" })).toBeVisible();
      await page.locator('#user-dropdown-button[data-logged-in="true"]').click();
      const logOutResponse = await waitForActionResponse(
        page,
        () => page.getByRole("menuitem", { name: "Log out" }).click(),
        { method: "POST", pathname: "/log-out", settle: false, status: 303 },
      );
      const logOutHeaders = await logOutResponse.request().allHeaders();
      expect(logOutHeaders.origin).toBe(SAME_ORIGIN_HEADERS.Origin);
      expect(logOutHeaders.referer).toBe(`${SAME_ORIGIN_HEADERS.Origin}/`);
      await page.waitForURL((url) => url.pathname === "/log-in");
      await expect(page.locator("main#main-content").getByRole("heading", { name: "Log In" })).toBeVisible();
    },
  );

  test("resend verification enforces cooldown and issues a replacement verification link", async ({
    notifications,
    owned,
    page,
  }) => {
    // Sign up a new unverified user and capture the initial verification code.
    const user = buildAuthUser();
    owned.defer(() => deleteUserByUsername(user.username));

    await signUpWithEmail(page, user);
    const userId = readUserIdByUsername(user.username);
    expect(userId).not.toBeNull();
    const initialCode = await waitForEmailVerificationCode(user.email);

    // Submit resend immediately from the login page during the 2-minute cooldown.
    await navigateToPath(page, "/log-in");
    await page.getByText("Didn't receive your verification email?", { exact: true }).click();
    const resendForm = page.getByRole("form", { name: "Resend verification email" });
    await resendForm.getByLabel("Email Address").fill(user.email);
    await resendForm.getByRole("button", { name: "Resend Verification Email" }).click();

    // Confirm generic feedback while the original verification code remains intact.
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(
      page.getByText(
        "If an unverified account matches that email address, we've sent a new verification email.",
        { exact: true },
      ),
    ).toBeVisible();
    expect(await waitForEmailVerificationCode(user.email)).toBe(initialCode);

    // Age the code past the 2-minute cooldown and resend again.
    ageEmailVerificationCode(user.email);
    await page.getByText("Didn't receive your verification email?", { exact: true }).click();
    const retryForm = page.getByRole("form", { name: "Resend verification email" });
    await retryForm.getByLabel("Email Address").fill(user.email);
    await retryForm.getByRole("button", { name: "Resend Verification Email" }).click();

    await expect(page).toHaveURL(/\/log-in$/);
    let replacementCode = null;
    await expect
      .poll(async () => {
        replacementCode = await waitForEmailVerificationCode(user.email);
        return replacementCode !== initialCode;
      })
      .toBe(true);
    notifications.expectNew([
      {
        kind: "email-verification",
        userIds: [userId],
      },
      {
        kind: "email-verification",
        userIds: [userId],
      },
    ]);

    // Confirm the superseded code fails while the replacement code verifies the account.
    await navigateToPath(page, `/verify-email/${initialCode}`);
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(
      page.getByText(
        "Error verifying email (links are only valid for 24 hours). You can request a new verification email below.",
        {
          exact: true,
        },
      ),
    ).toBeVisible();

    await navigateToPath(page, `/verify-email/${replacementCode}`);
    await expect(page).toHaveURL(/\/log-in$/);
    await expect(
      page.getByText("Email verified successfully. You can now log in using your credentials."),
    ).toBeVisible();

    await Promise.all([page.waitForURL((url) => url.pathname === "/"), logInWithEmail(page, user)]);
  });
});
