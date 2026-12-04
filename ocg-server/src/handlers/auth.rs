//! This module defines the handlers used for authentication: log in and sign
//! up pages, password and external provider log in, and account maintenance.
//! The dashboard authorization middleware lives in `middleware` and the
//! session dashboard context helpers in `session_context`.

use std::{collections::HashMap, time::Instant};

use askama::Template;
use async_trait::async_trait;
use axum::{
    Extension, Form,
    extract::{Path, Query, State, rejection::QueryRejection},
    http::{HeaderMap, StatusCode},
    response::{Html, IntoResponse, Redirect, Response},
};
use axum_messages::Messages;
use garde::Validate;
use openidconnect as oidc;
use password_auth::verify_password;
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::Deserialize;
use tower_sessions::Session;
use tracing::{info, instrument, warn};
use uuid::Uuid;

use crate::{
    auth::{
        self, AUTH_PROVIDER_KEY, AuthSession, Credentials, OAuth2Credentials, OidcCredentials,
        PasswordCredentials,
    },
    config::{HttpServerConfig, OAuth2Provider, OidcProvider},
    db::DynDB,
    handlers::{
        error::HandlerError,
        extractors::{CurrentUser, OAuth2, Oidc, ValidatedForm, ValidatedFormQs},
        rate_limit::too_many_requests,
    },
    services::{
        blocking::BlockingExecutor,
        notifications::payloads::{
            build_email_verification_notification, build_password_reset_notification,
        },
        rate_limit::{LogInFailureLimit, RateLimited},
    },
    templates::{self, PageId, auth::UserMenuState},
    types::user::{UserDetailsInput, UserPasswordInput},
    util::hash_password_reset_token,
    validation::{MAX_LEN_S, MIN_PASSWORD_LEN, trimmed_non_empty},
};

use self::session_context::select_first_community_and_group;

pub(crate) mod middleware;
pub(crate) mod session_context;
#[cfg(test)]
mod tests;

/// Session value for password authentication.
pub(crate) const AUTH_PROVIDER_EMAIL: &str = "email";

/// Generic confirmation shown after a forgot-password request to avoid account enumeration.
const FORGOT_PASSWORD_GENERIC_MESSAGE: &str =
    "If an eligible account matches that email address, we've sent password reset instructions.";

/// URL for the forgot password page.
pub(crate) const FORGOT_PASSWORD_URL: &str = "/forgot-password";

/// Friendly message for LF SSO email ownership conflicts.
const LF_SSO_EMAIL_CONFLICT_MESSAGE: &str = concat!(
    "Your LF SSO account matches an existing OCG account, but its email address is already used ",
    "by another account. Please contact the site administrators."
);

/// Friendly message for LF SSO identity ownership conflicts.
const LF_SSO_IDENTITY_CONFLICT_MESSAGE: &str =
    "This LF SSO account is already linked to another OCG account.";

/// Friendly message when an LF SSO account does not have a verified email.
const LF_SSO_UNVERIFIED_EMAIL_MESSAGE: &str =
    "Your LF SSO account must have a verified email address.";

/// URL for the log in page.
pub(crate) const LOG_IN_URL: &str = "/log-in";

/// Key used to store the next URL in the session.
pub(crate) const NEXT_URL_KEY: &str = "next_url";

/// Flash message shown when an external auth provider returns `access_denied`.
const OAUTH2_ACCESS_DENIED_MESSAGE: &str = "Authorization was cancelled or denied.";

/// Generic flash message shown when `OAuth2` authorization fails.
const OAUTH2_AUTHORIZATION_FAILED: &str = "OAuth2 authorization failed";

/// Key used to store the `OAuth2` CSRF state in the session.
pub(crate) const OAUTH2_CSRF_STATE_KEY: &str = "oauth2.csrf_state";

/// `OAuth2` error code returned when the user cancels or denies authorization.
const OAUTH2_ERROR_ACCESS_DENIED: &str = "access_denied";

/// Maximum length of an `OAuth2`/`OIDC` `error_description` value logged after sanitization.
const OAUTH2_ERROR_DESCRIPTION_LOG_MAX_LEN: usize = 200;

/// Maximum length of an `OAuth2`/`OIDC` `error` query value logged verbatim.
const OAUTH2_ERROR_LOG_MAX_LEN: usize = 64;

/// Key used to store the originating provider for the pending login flow.
const OAUTH2_FLOW_PROVIDER_KEY: &str = "oauth2.flow_provider";

/// Key used to store the `OAuth2` PKCE code verifier in the session.
const OAUTH2_PKCE_VERIFIER_KEY: &str = "oauth2.pkce_verifier";

/// Friendly message when an `OAuth2` account has no verified primary email.
const OAUTH2_UNVERIFIED_EMAIL_MESSAGE: &str =
    "Your account must have a verified primary email address.";

/// Generic flash message shown when `Oidc` authorization fails.
const OIDC_AUTHORIZATION_FAILED: &str = "OpenID Connect authorization failed";

/// Key used to store the `Oidc` nonce in the session.
pub(crate) const OIDC_NONCE_KEY: &str = "oidc.nonce";

/// Generic error shown when a password reset link is invalid, expired, or already used.
const PASSWORD_RESET_INVALID_MESSAGE: &str =
    "Invalid or expired password reset link. Please request a new one.";

/// Confirmation shown after a password reset completes.
const PASSWORD_RESET_SUCCESS_MESSAGE: &str =
    "Your password has been reset. You can now log in with your new password.";

/// Generic confirmation shown after a verification resend request to avoid account enumeration.
const RESEND_VERIFICATION_GENERIC_MESSAGE: &str =
    "If an unverified account matches that email address, we've sent a new verification email.";

/// Base URL for the password reset page.
pub(crate) const RESET_PASSWORD_URL: &str = "/reset-password";

/// URL for the sign up page.
pub(crate) const SIGN_UP_URL: &str = "/sign-up";

// Pages and sections handlers.

/// Handler that returns the forgot password page.
#[instrument(skip_all)]
pub(crate) async fn forgot_password_page(
    auth_session: AuthSession,
    messages: Messages,
    State(db): State<DynDB>,
) -> Result<impl IntoResponse, HandlerError> {
    // Redirect users who are already logged in
    if auth_session.user.is_some() {
        return Ok(Redirect::to("/").into_response());
    }

    // Load site settings for page rendering
    let site_settings = db.get_site_settings().await?;

    // Prepare template
    let template = templates::auth::ForgotPasswordPage {
        messages: messages.into_iter().collect(),
        page_id: PageId::ForgotPassword,
        path: FORGOT_PASSWORD_URL.to_string(),
        site_settings,
        user: UserMenuState::default(),
    };

    Ok(Html(template.render()?).into_response())
}

/// Handler that returns the log in page.
#[instrument(skip_all)]
pub(crate) async fn log_in_page(
    auth_session: AuthSession,
    messages: Messages,
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    Query(query): Query<HashMap<String, String>>,
) -> Result<impl IntoResponse, HandlerError> {
    // Check if the user is already logged in
    if auth_session.user.is_some() {
        return Ok(Redirect::to("/").into_response());
    }

    // Get site settings
    let site_settings = db.get_site_settings().await?;

    // Sanitize and encode the next url (if any)
    let next_url = sanitize_next_url(query.get("next_url").map(String::as_str))
        .map(|value| encode_next_url(&value));

    // Prepare template
    let template = templates::auth::LogInPage {
        login: server_cfg.login.clone(),
        messages: messages.into_iter().collect(),
        page_id: PageId::LogIn,
        path: LOG_IN_URL.to_string(),
        site_settings,
        user: UserMenuState::default(),

        next_url,
    };

    Ok(Html(template.render()?).into_response())
}

/// Handler that returns the password reset page for a valid reset token.
#[instrument(skip_all)]
pub(crate) async fn reset_password_page(
    auth_session: AuthSession,
    messages: Messages,
    State(db): State<DynDB>,
    Path(token): Path<String>,
) -> Result<impl IntoResponse, HandlerError> {
    // Reject malformed, unknown, or expired tokens without exposing details
    let invalid_redirect_url = invalid_reset_token_redirect_url(&auth_session);
    if !is_valid_password_reset_token_format(&token) {
        messages.error(PASSWORD_RESET_INVALID_MESSAGE);
        return Ok(Redirect::to(invalid_redirect_url).into_response());
    }
    let token_hash = hash_password_reset_token(&token);
    if !db.has_valid_password_reset_token(&token_hash).await? {
        messages.error(PASSWORD_RESET_INVALID_MESSAGE);
        return Ok(Redirect::to(invalid_redirect_url).into_response());
    }

    // Load site settings and user menu state for page rendering
    let site_settings = db.get_site_settings().await?;
    let user = UserMenuState::from_session(auth_session).await?;

    // Prepare template without embedding the secret token in the page path
    let template = templates::auth::ResetPasswordPage {
        messages: messages.into_iter().collect(),
        page_id: PageId::ResetPassword,
        path: RESET_PASSWORD_URL.to_string(),
        site_settings,
        token,
        user,
    };

    Ok(Html(template.render()?).into_response())
}

/// Handler that returns the sign up page.
#[instrument(skip_all)]
pub(crate) async fn sign_up_page(
    auth_session: AuthSession,
    messages: Messages,
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    Query(query): Query<HashMap<String, String>>,
) -> Result<impl IntoResponse, HandlerError> {
    // Check if the user is already logged in
    if auth_session.user.is_some() {
        return Ok(Redirect::to("/").into_response());
    }

    // Get site settings
    let site_settings = db.get_site_settings().await?;

    // Sanitize and encode the next url (if any)
    let next_url = sanitize_next_url(query.get("next_url").map(String::as_str))
        .map(|value| encode_next_url(&value));

    // Prepare template
    let template = templates::auth::SignUpPage {
        login: server_cfg.login.clone(),
        messages: messages.into_iter().collect(),
        page_id: PageId::SignUp,
        path: SIGN_UP_URL.to_string(),
        site_settings,
        user: UserMenuState::default(),

        next_url,
    };

    Ok(Html(template.render()?).into_response())
}

/// Handler for rendering the user menu section.
#[instrument(skip_all)]
pub(crate) async fn user_menu_section(
    auth_session: AuthSession,
) -> Result<impl IntoResponse, HandlerError> {
    // Prepare template
    let template = templates::auth::UserMenuSection {
        user: UserMenuState::from_session(auth_session).await?,
    };

    Ok(Html(template.render()?))
}

// Actions handlers.

/// Handler that initiates a password reset email when an eligible account exists.
#[instrument(skip_all)]
pub(crate) async fn forgot_password(
    messages: Messages,
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    Form(mut form): Form<EmailForm>,
) -> Result<impl IntoResponse, HandlerError> {
    // Normalize and validate the submitted email address
    form.email = form.email.trim().to_string();
    if let Err(err) = form.validate() {
        messages.error(err.to_string());
        return Ok(Redirect::to(FORGOT_PASSWORD_URL));
    }

    // Prepare the reset token digest and email template payload
    let reset = match build_password_reset_notification(db.as_ref(), &server_cfg).await {
        Ok(reset) => reset,
        Err(err) => {
            warn!(error = %format_args!("{err:#}"), "failed to prepare password reset notification");
            messages.error(
                "Something went wrong while processing your request. Please try again later.",
            );
            return Ok(Redirect::to(FORGOT_PASSWORD_URL));
        }
    };

    // Issue the token and queue the reset email when eligible and outside cooldown
    if let Err(err) = db.create_password_reset_token(&form.email, &reset).await {
        warn!(error = %format_args!("{err:#}"), "failed to create password reset token");
        messages
            .error("Something went wrong while processing your request. Please try again later.");
        return Ok(Redirect::to(FORGOT_PASSWORD_URL));
    }

    // Return the same confirmation regardless of whether an email was queued
    messages.success(FORGOT_PASSWORD_GENERIC_MESSAGE);
    Ok(Redirect::to(LOG_IN_URL))
}

/// Handler that logs the user in.
///
/// When the rate limiter provides a failed log-in limit, a failed attempt is
/// reserved for the client and username before authenticating and kept only
/// when the credentials are invalid.
#[instrument(skip_all)]
#[allow(clippy::too_many_arguments)]
pub(crate) async fn log_in(
    mut auth_session: AuthSession,
    messages: Messages,
    session: Session,
    log_in_failure_limit: Option<Extension<LogInFailureLimit>>,
    State(db): State<DynDB>,
    Query(query): Query<HashMap<String, String>>,
    headers: HeaderMap,
    Form(login_form): Form<LoginForm>,
) -> Result<Response, HandlerError> {
    // Sanitize next url
    let next_url = sanitize_next_url(query.get("next_url").map(String::as_str));

    // Validate form
    if let Err(e) = login_form.validate() {
        messages.error(e.to_string());
        let log_in_url = get_log_in_url(next_url.as_deref());
        return Ok(Redirect::to(&log_in_url).into_response());
    }

    // Reserve a failed attempt before authenticating, rejecting an exhausted pair
    let reservation = match log_in_failure_limit {
        Some(Extension(limit)) => match limit.reserve(&login_form.username, Instant::now()) {
            Ok(reservation) => Some(reservation),
            Err(RateLimited { retry_after }) => {
                return Ok(too_many_requests(&headers, retry_after));
            }
        },
        None => None,
    };

    // Authenticate user; a backend error drops the reservation, refunding it
    let creds = PasswordCredentials {
        password: login_form.password,
        username: login_form.username,
    };
    let Some(user) = auth_session
        .authenticate(Credentials::Password(creds))
        .await
        .map_err(|_| HandlerError::Auth)?
    else {
        // Keep the reserved attempt as a failure
        if let Some(reservation) = reservation {
            reservation.record_failure();
        }

        messages
            .error("Invalid credentials. Please make sure you have verified your email address.");
        let log_in_url = get_log_in_url(next_url.as_deref());
        return Ok(Redirect::to(&log_in_url).into_response());
    };

    // Refund the reserved attempt, since the credentials were valid
    drop(reservation);

    // Log user in
    auth_session.login(&user).await.map_err(|_| HandlerError::Auth)?;

    // Select the first community and group as selected in the session
    select_first_community_and_group(&db, &session, &user.user_id).await?;

    // Track auth provider in the session
    track_auth_provider(&session, AUTH_PROVIDER_EMAIL).await?;

    let next_url = next_url.as_deref().unwrap_or("/");
    Ok(Redirect::to(next_url).into_response())
}

/// Handler that logs the user out.
#[instrument(skip_all)]
pub(crate) async fn log_out(
    mut auth_session: AuthSession,
) -> Result<impl IntoResponse, HandlerError> {
    auth_session.logout().await.map_err(|_| HandlerError::Auth)?;

    Ok(Redirect::to(LOG_IN_URL))
}

/// Handler that completes the oauth2 authorization process.
#[instrument(skip_all)]
pub(crate) async fn oauth2_callback(
    mut auth_session: AuthSession,
    messages: Messages,
    session: Session,
    State(db): State<DynDB>,
    Path(provider): Path<OAuth2Provider>,
    query: Result<Query<OAuth2AuthorizationResponse>, QueryRejection>,
) -> Result<impl IntoResponse, HandlerError> {
    // Fall back to an empty response when callback query deserialization fails
    let flow_provider = oauth2_flow_provider(&provider);
    let response = callback_query_or_default(&flow_provider, query);

    oauth2_callback_with_auth(
        &mut auth_session,
        session,
        &db,
        provider,
        response,
        |message| drop(messages.error(message)),
    )
    .await
}

/// Handler that redirects the user to the oauth2 provider.
#[instrument(skip_all)]
pub(crate) async fn oauth2_redirect(
    session: Session,
    OAuth2(oauth2_provider): OAuth2,
    Path(provider): Path<OAuth2Provider>,
    Query(NextUrl { next_url }): Query<NextUrl>,
) -> Result<impl IntoResponse, HandlerError> {
    // Generate the authorization url with an S256 PKCE challenge
    let (pkce_challenge, pkce_verifier) = oauth2::PkceCodeChallenge::new_random_sha256();
    let mut builder = oauth2_provider
        .client
        .authorize_url(oauth2::CsrfToken::new_random)
        .set_pkce_challenge(pkce_challenge);
    for scope in &oauth2_provider.scopes {
        builder = builder.add_scope(oauth2::Scope::new(scope.clone()));
    }
    let (authorize_url, csrf_state) = builder.url();

    // Sanitize the next url (if provided)
    let next_url = sanitize_next_url(next_url.as_deref());

    // Save the csrf state, flow provider, pkce verifier and next url in the session
    session.insert(OAUTH2_CSRF_STATE_KEY, csrf_state.secret()).await?;
    session
        .insert(OAUTH2_FLOW_PROVIDER_KEY, oauth2_flow_provider(&provider))
        .await?;
    session
        .insert(OAUTH2_PKCE_VERIFIER_KEY, pkce_verifier.secret())
        .await?;
    session.insert(NEXT_URL_KEY, next_url).await?;

    // Redirect to the authorization url
    Ok(Redirect::to(authorize_url.as_str()))
}

/// Handler that completes the oidc authorization process.
#[instrument(skip_all)]
pub(crate) async fn oidc_callback(
    mut auth_session: AuthSession,
    messages: Messages,
    session: Session,
    State(db): State<DynDB>,
    Path(provider): Path<OidcProvider>,
    query: Result<Query<OAuth2AuthorizationResponse>, QueryRejection>,
) -> Result<impl IntoResponse, HandlerError> {
    // Fall back to an empty response when callback query deserialization fails
    let flow_provider = oidc_flow_provider(&provider);
    let response = callback_query_or_default(&flow_provider, query);

    oidc_callback_with_auth(
        &mut auth_session,
        session,
        &db,
        provider,
        response,
        |message| drop(messages.error(message)),
    )
    .await
}

/// Handler that redirects the user to the oidc provider.
#[instrument(skip_all)]
pub(crate) async fn oidc_redirect(
    session: Session,
    Oidc(oidc_provider): Oidc,
    Path(provider): Path<OidcProvider>,
    Query(NextUrl { next_url }): Query<NextUrl>,
) -> Result<impl IntoResponse, HandlerError> {
    // Generate the authorization url with an S256 PKCE challenge
    let (pkce_challenge, pkce_verifier) = oidc::PkceCodeChallenge::new_random_sha256();
    let mut builder = oidc_provider
        .client
        .authorize_url(
            oidc::AuthenticationFlow::<oidc::core::CoreResponseType>::AuthorizationCode,
            oidc::CsrfToken::new_random,
            oidc::Nonce::new_random,
        )
        .set_pkce_challenge(pkce_challenge);
    for scope in &oidc_provider.scopes {
        builder = builder.add_scope(oidc::Scope::new(scope.clone()));
    }
    let (authorize_url, csrf_state, nonce) = builder.url();

    // Sanitize the next url (if provided)
    let next_url = sanitize_next_url(next_url.as_deref());

    // Save the csrf state, flow provider, pkce verifier, nonce and next url in the session
    session.insert(OAUTH2_CSRF_STATE_KEY, csrf_state.secret()).await?;
    session
        .insert(OAUTH2_FLOW_PROVIDER_KEY, oidc_flow_provider(&provider))
        .await?;
    session
        .insert(OAUTH2_PKCE_VERIFIER_KEY, pkce_verifier.secret())
        .await?;
    session.insert(OIDC_NONCE_KEY, nonce.secret()).await?;
    session.insert(NEXT_URL_KEY, next_url).await?;

    // Redirect to the authorization url
    Ok(Redirect::to(authorize_url.as_str()))
}

/// Handler that resends an email verification link for an unverified registered user.
#[instrument(skip_all)]
pub(crate) async fn resend_verification(
    messages: Messages,
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    Query(query): Query<HashMap<String, String>>,
    Form(mut form): Form<EmailForm>,
) -> Result<impl IntoResponse, HandlerError> {
    // Preserve the requested post-login destination on redirect
    let next_url = sanitize_next_url(query.get("next_url").map(String::as_str));
    let log_in_url = get_log_in_url(next_url.as_deref());

    // Normalize and validate the submitted email address
    form.email = form.email.trim().to_string();
    if let Err(err) = form.validate() {
        messages.error(err.to_string());
        return Ok(Redirect::to(&log_in_url));
    }

    // Prepare the verification code and email template payload
    let verification = match build_email_verification_notification(db.as_ref(), &server_cfg).await {
        Ok(verification) => verification,
        Err(err) => {
            warn!(error = %format_args!("{err:#}"), "failed to prepare verification resend notification");
            messages.error(
                "Something went wrong while processing your request. Please try again later.",
            );
            return Ok(Redirect::to(&log_in_url));
        }
    };

    // Issue a replacement code when eligible and outside the per-user cooldown
    if let Err(err) = db.resend_email_verification(&form.email, &verification).await {
        warn!(error = %format_args!("{err:#}"), "failed to resend email verification");
        messages
            .error("Something went wrong while processing your request. Please try again later.");
        return Ok(Redirect::to(&log_in_url));
    }

    // Return the same confirmation regardless of whether an email was queued
    messages.success(RESEND_VERIFICATION_GENERIC_MESSAGE);
    Ok(Redirect::to(&log_in_url))
}

/// Handler that consumes a password reset token and sets a new password.
#[instrument(skip_all)]
pub(crate) async fn reset_password(
    mut auth_session: AuthSession,
    messages: Messages,
    State(blocking_executor): State<BlockingExecutor>,
    State(db): State<DynDB>,
    Path(token): Path<String>,
    Form(form): Form<ResetPasswordForm>,
) -> Result<impl IntoResponse, HandlerError> {
    // Reject malformed, unknown, or expired tokens before form validation or Argon2id work
    let invalid_redirect_url = invalid_reset_token_redirect_url(&auth_session);
    if !is_valid_password_reset_token_format(&token) {
        messages.error(PASSWORD_RESET_INVALID_MESSAGE);
        return Ok(Redirect::to(invalid_redirect_url));
    }
    let token_hash = hash_password_reset_token(&token);
    if !db.has_valid_password_reset_token(&token_hash).await? {
        messages.error(PASSWORD_RESET_INVALID_MESSAGE);
        return Ok(Redirect::to(invalid_redirect_url));
    }

    // Validate the new password and confirmation before running Argon2id hashing
    if let Err(err) = form.validate() {
        let message = if form.password == form.password_confirmation {
            err.to_string()
        } else {
            "Passwords do not match.".to_string()
        };
        messages.error(message);
        return Ok(Redirect::to(&format!("{RESET_PASSWORD_URL}/{token}")));
    }

    // Hash the new password within the shared CPU-heavy work bound
    let password_hash = blocking_executor
        .run(move || password_auth::generate_hash(&form.password))
        .await?;

    // Atomically consume the token, update the password, and rotate auth_hash
    if let Err(err) = db.reset_password(&token_hash, &password_hash).await {
        return match HandlerError::from(err) {
            HandlerError::Database(_) => {
                messages.error(PASSWORD_RESET_INVALID_MESSAGE);
                Ok(Redirect::to(invalid_redirect_url))
            }
            other => Err(other),
        };
    }

    // Flush any active session before storing the post-reset confirmation flash message
    if auth_session.user.is_some()
        && let Err(err) = auth_session.logout().await
    {
        warn!(error = %format_args!("{err:#}"), "failed to delete current session after password reset");
    }

    messages.success(PASSWORD_RESET_SUCCESS_MESSAGE);
    Ok(Redirect::to(LOG_IN_URL))
}

/// Handler that signs up a new user.
#[instrument(skip_all)]
pub(crate) async fn sign_up(
    messages: Messages,
    State(blocking_executor): State<BlockingExecutor>,
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
    Query(query): Query<HashMap<String, String>>,
    Form(mut profile): Form<auth::ExternalUserProfile>,
) -> Result<impl IntoResponse, HandlerError> {
    // Sanitize next url
    let next_url = sanitize_next_url(query.get("next_url").map(String::as_str));

    // Validate form
    if let Err(e) = profile.validate() {
        messages.error(e.to_string());
        return Ok(get_sign_up_url(next_url.as_deref()).into_response());
    }

    // Check if the password has been provided
    let Some(password) = profile.password.take() else {
        return Ok((StatusCode::BAD_REQUEST, "password not provided").into_response());
    };

    // Generate password hash within the shared CPU-heavy work bound
    let password_hash = blocking_executor
        .run(move || password_auth::generate_hash(&password))
        .await?;
    profile.password = Some(password_hash);

    // Prepare the required email verification notification before mutating users
    let Ok(verification) = build_email_verification_notification(db.as_ref(), &server_cfg).await
    else {
        messages.error("Something went wrong while signing up. Please try again later.");
        return Ok(Redirect::to(SIGN_UP_URL).into_response());
    };

    // Sign up the user, reusing pre-registered invitation placeholders when present
    let sign_up_result = match db
        .activate_pre_registered_user_email_password(&profile, &verification)
        .await
    {
        Ok(Some((user, verification_code))) => Ok((user, Some(verification_code))),
        Ok(None) => db.sign_up_user(&profile, false, Some(verification)).await,
        Err(err) => Err(err),
    };
    let Ok((_user, email_verification_code)) = sign_up_result else {
        // Redirect to the sign up page on error
        messages.error("Something went wrong while signing up. Please try again later.");
        return Ok(Redirect::to(SIGN_UP_URL).into_response());
    };

    // Notify the user that database-side verification email enqueue was requested
    if email_verification_code.is_some() {
        messages.success("Please verify your email to complete the sign up process.");
    }

    // Redirect to the log in page on success
    let log_in_url = get_log_in_url(next_url.as_deref());
    Ok(Redirect::to(&log_in_url).into_response())
}

/// Handler that updates the user's details.
#[instrument(skip_all)]
pub(crate) async fn update_user_details(
    CurrentUser(user): CurrentUser,
    messages: Messages,
    State(db): State<DynDB>,
    ValidatedFormQs(user_data): ValidatedFormQs<UserDetailsInput>,
) -> Result<impl IntoResponse, HandlerError> {
    // Update user in database
    let user_id = user.user_id;
    db.update_user_details(&user_id, &user_data).await?;
    messages.success("User details updated successfully.");

    Ok((StatusCode::NO_CONTENT, [("HX-Trigger", "refresh-body")]).into_response())
}

/// Handler that updates the user's password.
#[instrument(skip_all)]
pub(crate) async fn update_user_password(
    mut auth_session: AuthSession,
    CurrentUser(user): CurrentUser,
    State(blocking_executor): State<BlockingExecutor>,
    State(db): State<DynDB>,
    ValidatedForm(input): ValidatedForm<UserPasswordInput>,
) -> Result<impl IntoResponse, HandlerError> {
    // Check if the old password provided is correct
    let Some(old_password_hash) = db.get_user_password(&user.user_id).await? else {
        return Ok(StatusCode::BAD_REQUEST.into_response());
    };
    if blocking_executor
        .run(move || verify_password(&input.old_password, &old_password_hash))
        .await?
        .is_err()
    {
        return Ok(StatusCode::FORBIDDEN.into_response());
    }

    // Hash the new password within the shared CPU-heavy work bound and update it
    let new_password_hash = blocking_executor
        .run(move || password_auth::generate_hash(&input.new_password))
        .await?;
    db.update_user_password(&user.user_id, &new_password_hash).await?;

    // Best-effort invalidate the current session after changing credentials
    if let Err(err) = auth_session.logout().await {
        warn!(error = %format_args!("{err:#}"), "failed to delete current session after password change");
    }

    Ok(Redirect::to(LOG_IN_URL).into_response())
}

/// Handler that verifies the user's email.
#[instrument(skip_all)]
pub(crate) async fn verify_email(
    messages: Messages,
    State(db): State<DynDB>,
    Path(code): Path<Uuid>,
) -> Result<impl IntoResponse, HandlerError> {
    // Verify the email
    if db.verify_email(&code).await.is_ok() {
        messages.success("Email verified successfully. You can now log in using your credentials.");
    } else {
        messages.error(
            "Error verifying email (links are only valid for 24 hours). You can request a new verification email below.",
        );
    }
    Ok(Redirect::to(LOG_IN_URL))
}

// Auth callback helpers.

/// Outcome of validating external auth callback query parameters after CSRF verification.
#[cfg_attr(test, derive(Debug, PartialEq, Eq))]
enum CallbackCodeOutcome {
    /// Provider returned an authorization code ready for token exchange.
    Code(String),
    /// Resource owner or authorization server denied the request (`error=access_denied`).
    Denied,
    /// Provider returned another error or omitted the authorization code.
    Failed,
}

/// Pending external authentication flow values removed from the session.
struct PendingAuthFlow {
    /// CSRF state token generated when starting the flow.
    csrf_state: Option<oauth2::CsrfToken>,
    /// Originating provider marker (`oauth2:<provider>` or `oidc:<provider>`).
    flow_provider: Option<String>,
    /// Sanitized post-login redirect path, if any.
    next_url: Option<String>,
    /// `Oidc` nonce generated when starting an `Oidc` flow.
    nonce: Option<oidc::Nonce>,
    /// PKCE code verifier generated when starting the flow.
    pkce_verifier: Option<oauth2::PkceCodeVerifier>,
}

#[async_trait]
trait CallbackAuth {
    async fn authenticate_oauth2(
        &mut self,
        code: String,
        pkce_verifier: oauth2::PkceCodeVerifier,
        provider: OAuth2Provider,
    ) -> Result<Option<auth::User>, String>;

    async fn authenticate_oidc(
        &mut self,
        code: String,
        nonce: oidc::Nonce,
        pkce_verifier: oidc::PkceCodeVerifier,
        provider: OidcProvider,
    ) -> Result<Option<auth::User>, String>;

    async fn log_in(&mut self, user: &auth::User) -> Result<(), HandlerError>;
}

#[async_trait]
impl CallbackAuth for AuthSession {
    async fn authenticate_oauth2(
        &mut self,
        code: String,
        pkce_verifier: oauth2::PkceCodeVerifier,
        provider: OAuth2Provider,
    ) -> Result<Option<auth::User>, String> {
        self.authenticate(Credentials::OAuth2(OAuth2Credentials {
            code,
            pkce_verifier,
            provider,
        }))
        .await
        .map_err(|e| format!("{e:#}"))
    }

    async fn authenticate_oidc(
        &mut self,
        code: String,
        nonce: oidc::Nonce,
        pkce_verifier: oidc::PkceCodeVerifier,
        provider: OidcProvider,
    ) -> Result<Option<auth::User>, String> {
        self.authenticate(Credentials::Oidc(OidcCredentials {
            code,
            nonce,
            pkce_verifier,
            provider,
        }))
        .await
        .map_err(|e| format!("{e:#}"))
    }

    async fn log_in(&mut self, user: &auth::User) -> Result<(), HandlerError> {
        self.login(user).await.map_err(|_| HandlerError::Auth)
    }
}

/// Completes an `OAuth2` callback flow using the given authentication backend.
async fn oauth2_callback_with_auth<A, F>(
    auth: &mut A,
    session: Session,
    db: &DynDB,
    provider: OAuth2Provider,
    response: OAuth2AuthorizationResponse,
    on_error: F,
) -> Result<Redirect, HandlerError>
where
    A: CallbackAuth,
    F: FnOnce(String),
{
    let OAuth2AuthorizationResponse {
        code,
        error,
        error_description,
        state,
    } = response;
    let expected_flow_provider = oauth2_flow_provider(&provider);

    // Consume all pending external-auth flow keys from the session
    let flow = consume_pending_auth_flow(&session).await?;

    // Verify oauth2 csrf state and originating provider
    let (Some(state), Some(state_in_session), Some(flow_provider)) =
        (state, flow.csrf_state, flow.flow_provider)
    else {
        on_error(OAUTH2_AUTHORIZATION_FAILED.to_string());
        return Ok(Redirect::to(LOG_IN_URL));
    };
    if state_in_session.secret() != state.secret() || flow_provider != expected_flow_provider {
        on_error(OAUTH2_AUTHORIZATION_FAILED.to_string());
        return Ok(Redirect::to(LOG_IN_URL));
    }

    // Resolve the callback query into an authorization code or redirect back to log in
    let log_in_url = get_log_in_url(flow.next_url.as_deref());
    let code = match resolve_authorization_code(
        &expected_flow_provider,
        code,
        error.as_deref(),
        error_description.as_deref(),
    ) {
        CallbackCodeOutcome::Code(code) => code,
        CallbackCodeOutcome::Denied => {
            on_error(OAUTH2_ACCESS_DENIED_MESSAGE.to_string());
            return Ok(Redirect::to(&log_in_url));
        }
        CallbackCodeOutcome::Failed => {
            on_error(OAUTH2_AUTHORIZATION_FAILED.to_string());
            return Ok(Redirect::to(&log_in_url));
        }
    };

    // Verify pkce verifier is present before exchanging the authorization code
    let Some(pkce_verifier) = flow.pkce_verifier else {
        on_error(OAUTH2_AUTHORIZATION_FAILED.to_string());
        return Ok(Redirect::to(&log_in_url));
    };

    // Authenticate user
    let user = match auth.authenticate_oauth2(code, pkce_verifier, provider.clone()).await {
        Ok(Some(user)) => user,
        Ok(None) => {
            on_error(OAUTH2_AUTHORIZATION_FAILED.to_string());
            return Ok(Redirect::to(&log_in_url));
        }
        Err(err) => {
            warn!(error = %err, provider = provider.as_ref(), "oauth2 authentication failed");
            on_error(oauth2_authorization_error_message(&err));
            return Ok(Redirect::to(&log_in_url));
        }
    };

    // Log user in
    auth.log_in(&user).await?;

    // Select the first community and group as selected in the session
    select_first_community_and_group(db, &session, &user.user_id).await?;

    // Track auth provider in the session
    track_auth_provider(&session, provider.as_ref()).await?;

    let next_url = flow.next_url.as_deref().unwrap_or("/");
    Ok(Redirect::to(next_url))
}

/// Completes an `Oidc` callback flow using the given authentication backend.
async fn oidc_callback_with_auth<A, F>(
    auth: &mut A,
    session: Session,
    db: &DynDB,
    provider: OidcProvider,
    response: OAuth2AuthorizationResponse,
    on_error: F,
) -> Result<Redirect, HandlerError>
where
    A: CallbackAuth,
    F: FnOnce(String),
{
    let OAuth2AuthorizationResponse {
        code,
        error,
        error_description,
        state,
    } = response;
    let expected_flow_provider = oidc_flow_provider(&provider);

    // Consume all pending external-auth flow keys from the session
    let flow = consume_pending_auth_flow(&session).await?;

    // Verify oidc csrf state and originating provider
    let (Some(state), Some(state_in_session), Some(flow_provider)) =
        (state, flow.csrf_state, flow.flow_provider)
    else {
        on_error(OIDC_AUTHORIZATION_FAILED.to_string());
        return Ok(Redirect::to(LOG_IN_URL));
    };
    if state_in_session.secret() != state.secret() || flow_provider != expected_flow_provider {
        on_error(OIDC_AUTHORIZATION_FAILED.to_string());
        return Ok(Redirect::to(LOG_IN_URL));
    }

    // Resolve the callback query into an authorization code or redirect back to log in
    let log_in_url = get_log_in_url(flow.next_url.as_deref());
    let code = match resolve_authorization_code(
        &expected_flow_provider,
        code,
        error.as_deref(),
        error_description.as_deref(),
    ) {
        CallbackCodeOutcome::Code(code) => code,
        CallbackCodeOutcome::Denied => {
            on_error(OAUTH2_ACCESS_DENIED_MESSAGE.to_string());
            return Ok(Redirect::to(&log_in_url));
        }
        CallbackCodeOutcome::Failed => {
            on_error(OIDC_AUTHORIZATION_FAILED.to_string());
            return Ok(Redirect::to(&log_in_url));
        }
    };

    // Verify pkce verifier and nonce are present before exchanging the authorization code
    let (Some(pkce_verifier), Some(nonce)) = (flow.pkce_verifier, flow.nonce) else {
        on_error(OIDC_AUTHORIZATION_FAILED.to_string());
        return Ok(Redirect::to(&log_in_url));
    };

    // Authenticate user
    let user = match auth
        .authenticate_oidc(code, nonce, pkce_verifier, provider.clone())
        .await
    {
        Ok(Some(user)) => user,
        Ok(None) => {
            on_error(OIDC_AUTHORIZATION_FAILED.to_string());
            return Ok(Redirect::to(&log_in_url));
        }
        Err(err) => {
            warn!(error = %err, provider = provider.as_ref(), "oidc authentication failed");
            on_error(oidc_authorization_error_message(&err));
            return Ok(Redirect::to(&log_in_url));
        }
    };

    // Log user in
    auth.log_in(&user).await?;

    // Select the first community and group as selected in the session
    select_first_community_and_group(db, &session, &user.user_id).await?;

    // Track auth provider in the session
    track_auth_provider(&session, provider.as_ref()).await?;

    let next_url = flow.next_url.as_deref().unwrap_or("/");
    Ok(Redirect::to(next_url))
}

// Types.

/// Email-only form data for forgot-password and resend-verification requests.
#[derive(Debug, Deserialize, Validate)]
pub(crate) struct EmailForm {
    /// Email address submitted by the user.
    #[garde(email, length(max = MAX_LEN_S))]
    pub email: String,
}

/// Login form data from the user.
#[derive(Debug, Deserialize, Validate)]
pub(crate) struct LoginForm {
    /// Password for authentication.
    #[garde(custom(trimmed_non_empty), length(max = MAX_LEN_S))]
    pub password: String,
    /// Username for authentication.
    #[garde(custom(trimmed_non_empty), length(max = MAX_LEN_S))]
    pub username: String,
}

/// Form data submitted to complete a password reset.
#[derive(Deserialize, Validate)]
pub(crate) struct ResetPasswordForm {
    /// New password chosen by the user.
    #[garde(custom(trimmed_non_empty), length(min = MIN_PASSWORD_LEN, max = MAX_LEN_S))]
    pub password: String,
    /// Confirmation that must match `password`.
    #[garde(matches(password))]
    pub password_confirmation: String,
}

// Deserialization helpers.

/// `OAuth2` authorization callback query parameters.
#[derive(Debug, Clone, Default, Deserialize)]
pub(crate) struct OAuth2AuthorizationResponse {
    /// Authorization code returned by the `OAuth2` provider.
    code: Option<String>,
    /// Error code returned by the `OAuth2` provider when authorization does not succeed.
    error: Option<String>,
    /// Provider error description used only for sanitized operational logging.
    error_description: Option<String>,
    /// CSRF state returned by the `OAuth2` provider.
    state: Option<oauth2::CsrfToken>,
}

/// Next URL to redirect to after authentication.
#[derive(Debug, Deserialize)]
pub(crate) struct NextUrl {
    /// The next URL to redirect to, if provided.
    pub next_url: Option<String>,
}

// Helpers.

/// Returns extracted callback query parameters, falling back to an empty response on parse error.
fn callback_query_or_default(
    flow_provider: &str,
    query: Result<Query<OAuth2AuthorizationResponse>, QueryRejection>,
) -> OAuth2AuthorizationResponse {
    match query {
        Ok(Query(response)) => response,
        Err(err) => {
            warn!(
                error = %err,
                flow_provider = flow_provider,
                "failed to deserialize external auth callback query"
            );
            OAuth2AuthorizationResponse::default()
        }
    }
}

/// Removes and returns all pending external-auth flow keys from the session.
async fn consume_pending_auth_flow(session: &Session) -> Result<PendingAuthFlow, HandlerError> {
    // Remove security-sensitive flow keys before reading optional navigation state
    let csrf_state = session.remove::<oauth2::CsrfToken>(OAUTH2_CSRF_STATE_KEY).await?;
    let flow_provider = session.remove::<String>(OAUTH2_FLOW_PROVIDER_KEY).await?;
    let nonce = session.remove::<oidc::Nonce>(OIDC_NONCE_KEY).await?;
    let pkce_verifier = session
        .remove::<oauth2::PkceCodeVerifier>(OAUTH2_PKCE_VERIFIER_KEY)
        .await?;

    // Remove next_url last and ignore non-string values so cleanup cannot fail partway
    let next_url = session
        .remove::<serde_json::Value>(NEXT_URL_KEY)
        .await?
        .as_ref()
        .and_then(serde_json::Value::as_str)
        .and_then(|value| sanitize_next_url(Some(value)));

    Ok(PendingAuthFlow {
        csrf_state,
        flow_provider,
        next_url,
        nonce,
        pkce_verifier,
    })
}

/// Percent-encode a `next_url` so it can be safely embedded in a query string.
fn encode_next_url(next_url: &str) -> String {
    utf8_percent_encode(next_url, NON_ALPHANUMERIC).to_string()
}

/// Get the log in url including the next url if provided.
fn get_log_in_url(next_url: Option<&str>) -> String {
    let mut log_in_url = LOG_IN_URL.to_string();
    if let Some(next_url) = sanitize_next_url(next_url) {
        log_in_url = format!("{log_in_url}?next_url={}", encode_next_url(&next_url));
    }
    log_in_url
}

/// Get the sign up url including the next url if provided.
fn get_sign_up_url(next_url: Option<&str>) -> Redirect {
    let mut sign_up_url = SIGN_UP_URL.to_string();
    if let Some(next_url) = sanitize_next_url(next_url) {
        sign_up_url = format!("{sign_up_url}?next_url={}", encode_next_url(&next_url));
    }
    Redirect::to(&sign_up_url)
}

/// Returns the redirect target when a password reset link is invalid or expired.
///
/// Authenticated users are sent to `/dashboard/user` where flash messages are
/// rendered immediately instead of bouncing through `/forgot-password` -> `/`.
fn invalid_reset_token_redirect_url(auth_session: &AuthSession) -> &'static str {
    if auth_session.user.is_some() {
        "/dashboard/user"
    } else {
        FORGOT_PASSWORD_URL
    }
}

/// Returns whether a password reset token uses a safe URL-safe format and length.
fn is_valid_password_reset_token_format(token: &str) -> bool {
    !token.is_empty()
        && token.len() <= MAX_LEN_S
        && token
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// Formats `OAuth2` authorization errors for user-facing flash messages.
fn oauth2_authorization_error_message(err: &str) -> String {
    if err.contains(auth::EXTERNAL_AUTH_EMAIL_NOT_VERIFIED_ERROR) {
        return OAUTH2_UNVERIFIED_EMAIL_MESSAGE.to_string();
    }

    OAUTH2_AUTHORIZATION_FAILED.to_string()
}

/// Formats the session marker binding a pending login flow to an `OAuth2` provider.
fn oauth2_flow_provider(provider: &OAuth2Provider) -> String {
    format!("oauth2:{}", provider.as_ref())
}

/// Formats OIDC authorization errors for user-facing flash messages.
fn oidc_authorization_error_message(err: &str) -> String {
    if err.contains(auth::EXTERNAL_AUTH_EMAIL_CONFLICT_ERROR) {
        return LF_SSO_EMAIL_CONFLICT_MESSAGE.to_string();
    }

    if err.contains(auth::EXTERNAL_AUTH_IDENTITY_CONFLICT_ERROR) {
        return LF_SSO_IDENTITY_CONFLICT_MESSAGE.to_string();
    }

    if err.contains(auth::EXTERNAL_AUTH_OIDC_EMAIL_NOT_VERIFIED_ERROR) {
        return LF_SSO_UNVERIFIED_EMAIL_MESSAGE.to_string();
    }

    OIDC_AUTHORIZATION_FAILED.to_string()
}

/// Formats the session marker binding a pending login flow to an `Oidc` provider.
fn oidc_flow_provider(provider: &OidcProvider) -> String {
    format!("oidc:{}", provider.as_ref())
}

/// Resolves callback query parameters into an authorization code or terminal outcome.
fn resolve_authorization_code(
    flow_provider: &str,
    code: Option<String>,
    error: Option<&str>,
    error_description: Option<&str>,
) -> CallbackCodeOutcome {
    // Handle explicit provider errors before inspecting any code parameter
    if let Some(error) = error {
        let error_description = sanitize_oauth2_error_description_for_log(error_description);
        if error == OAUTH2_ERROR_ACCESS_DENIED {
            info!(
                error_description = error_description.as_deref(),
                flow_provider = flow_provider,
                "external auth authorization denied"
            );
            return CallbackCodeOutcome::Denied;
        }

        warn!(
            error = sanitize_oauth2_error_for_log(error),
            error_description = error_description.as_deref(),
            flow_provider = flow_provider,
            "external auth provider returned authorization error"
        );
        return CallbackCodeOutcome::Failed;
    }

    // Require a non-empty authorization code for token exchange
    let Some(code) = code.filter(|code| !code.trim().is_empty()) else {
        warn!(
            flow_provider = flow_provider,
            "external auth callback missing authorization code"
        );
        return CallbackCodeOutcome::Failed;
    };

    CallbackCodeOutcome::Code(code)
}

/// Sanitize a `next_url` value ensuring it points to an in-site path.
fn sanitize_next_url(next_url: Option<&str>) -> Option<String> {
    // Ignore missing or blank values
    let value = next_url?.trim();
    if value.is_empty() {
        return None;
    }

    // Reject backslashes and control characters: browsers treat `\` as `/`
    // and strip tabs and newlines, so either can turn the path into an
    // off-site URL; rejecting only falls back to `/`
    if value.chars().any(|c| c == '\\' || c.is_control()) {
        return None;
    }

    // Accept only absolute paths on this site
    if !value.starts_with('/') || value.starts_with("//") {
        return None;
    }
    Some(value.to_string())
}

/// Cleans and bounds a provider `error_description` for single-line operational logs.
fn sanitize_oauth2_error_description_for_log(description: Option<&str>) -> Option<String> {
    // Replace control characters with spaces and collapse whitespace runs
    let cleaned = description?
        .chars()
        .map(|ch| if ch.is_control() { ' ' } else { ch })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    if cleaned.is_empty() {
        return None;
    }

    // Truncate at a character boundary so log lines remain bounded
    Some(cleaned.chars().take(OAUTH2_ERROR_DESCRIPTION_LOG_MAX_LEN).collect())
}

/// Returns the error code when it matches the bounded ASCII token format, or `"unknown"`.
fn sanitize_oauth2_error_for_log(error: &str) -> &str {
    if !error.is_empty()
        && error.len() <= OAUTH2_ERROR_LOG_MAX_LEN
        && error.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        error
    } else {
        "unknown"
    }
}

/// Stores the authentication provider used for the current login.
async fn track_auth_provider(session: &Session, provider: &str) -> Result<(), HandlerError> {
    session.insert(AUTH_PROVIDER_KEY, provider).await?;
    Ok(())
}
