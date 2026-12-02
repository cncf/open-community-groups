//! HTTP handlers for the global site not found page.

use askama::Template;
use axum::{
    extract::State,
    http::{Method, StatusCode, Uri},
    response::{Html, IntoResponse, Redirect, Response},
};
use tracing::instrument;

use crate::{
    config::HttpServerConfig,
    db::DynDB,
    handlers::{
        auth::FORGOT_PASSWORD_URL, error::HandlerError, extend_public_shared_cache_headers,
    },
    router::RESET_PASSWORD_PATH_PREFIX,
    templates::{PageId, auth::UserMenuState, site::not_found::Page},
    types::site::SiteSettings,
};

/// Stable template path for not found pages.
const NOT_FOUND_PATH: &str = "/404";

// Pages handlers.

/// Handler that renders the global site not found page.
#[instrument(skip_all)]
pub(crate) async fn page(
    method: Method,
    uri: Uri,
    State(db): State<DynDB>,
    State(server_cfg): State<HttpServerConfig>,
) -> Result<Response, HandlerError> {
    // Redirect unmatched GET/HEAD requests under `/reset-password/` away from
    // the token-bearing URL instead of rendering a boosted 404 under reset headers
    if matches!(method, Method::GET | Method::HEAD)
        && uri.path().starts_with(RESET_PASSWORD_PATH_PREFIX)
    {
        let redirect_url = if server_cfg.login.email {
            FORGOT_PASSWORD_URL
        } else {
            "/"
        };
        return Ok(Redirect::to(redirect_url).into_response());
    }

    // Load site settings
    let site_settings = db.get_site_settings().await?;

    // Render not found page
    render(site_settings)
}

// Helpers.

/// Renders the global site not found page.
#[instrument(skip_all)]
pub(crate) fn render(site_settings: SiteSettings) -> Result<Response, HandlerError> {
    // Prepare template
    let template = Page {
        page_id: PageId::SiteNotFound,
        path: NOT_FOUND_PATH.to_string(),
        site_settings,
        user: UserMenuState::default(),
    };

    // Prepare response headers
    let headers = extend_public_shared_cache_headers(&[
        ("X-OCG-Not-Found", "true"),
        ("HX-Retarget", "body"),
        ("HX-Reswap", "innerHTML"),
    ])?;

    Ok((StatusCode::NOT_FOUND, headers, Html(template.render()?)).into_response())
}
