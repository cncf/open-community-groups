//! Community dashboard group types.

use std::collections::BTreeMap;

use garde::Validate;
use serde::{Deserialize, Serialize};
use serde_with::skip_serializing_none;
use uuid::Uuid;

use crate::{
    types::{
        dashboard,
        group::GroupSummary,
        pagination::{Pagination, ToRawQuery},
        payments::{GroupPaymentRecipient, PaymentConfigurationValidation},
    },
    validation::{
        MAX_LEN_COUNTRY_CODE, MAX_LEN_DESCRIPTION, MAX_LEN_DESCRIPTION_SHORT, MAX_LEN_ENTITY_NAME,
        MAX_LEN_L, MAX_LEN_M, MAX_LEN_S, MAX_PAGINATION_LIMIT, image_url_opt, image_url_vec,
        trimmed_non_empty, trimmed_non_empty_opt, trimmed_non_empty_tag_vec, url_map_values,
        utm_value_vec, valid_group_pretty_slug, valid_latitude, valid_longitude,
        valid_payment_recipient, web_url_opt,
    },
};

/// Filter parameters for community groups pagination.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize, Validate)]
pub(crate) struct CommunityGroupsFilters {
    /// Number of results per page.
    #[serde(default = "dashboard::default_limit")]
    #[garde(range(min = 1, max = MAX_PAGINATION_LIMIT))]
    pub limit: Option<usize>,
    /// Pagination offset for results.
    #[serde(default = "dashboard::default_offset")]
    #[garde(skip)]
    pub offset: Option<usize>,
    /// Text search query.
    #[serde(default, deserialize_with = "crate::validation::blank_string_as_none")]
    #[garde(custom(trimmed_non_empty_opt), length(max = MAX_LEN_M))]
    pub ts_query: Option<String>,
}

crate::impl_pagination_and_raw_query!(CommunityGroupsFilters, limit, offset);

/// Paginated community groups returned for the community dashboard.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub(crate) struct CommunityGroupsOutput {
    /// Whether the community is active; its public pages are unavailable otherwise.
    pub community_active: bool,
    /// Groups on the current page, including inactive ones.
    pub groups: Vec<GroupSummary>,
    /// Total number of groups matching the filters.
    pub total: usize,
}

/// Group details for dashboard management.
#[skip_serializing_none]
#[derive(Debug, Clone, Default, Serialize, Deserialize, Validate)]
pub(crate) struct GroupInput {
    /// Category this group belongs to.
    #[garde(skip)]
    pub category_id: Uuid,
    /// Group description.
    #[garde(custom(trimmed_non_empty), length(max = MAX_LEN_DESCRIPTION))]
    pub description: String,
    /// Group name.
    #[garde(custom(trimmed_non_empty), length(max = MAX_LEN_ENTITY_NAME))]
    pub name: String,

    /// URL to the group's banner image shown in dark mode in place of
    /// `banner_url`. On its own, without `banner_url`, it is ignored.
    #[garde(custom(image_url_opt))]
    pub banner_dark_url: Option<String>,
    /// URL to the group's mobile banner image shown in dark mode in place of
    /// `banner_mobile_url`. On its own, without `banner_mobile_url`, it is
    /// ignored.
    #[garde(custom(image_url_opt))]
    pub banner_mobile_dark_url: Option<String>,
    /// URL to the group's banner image optimized for mobile devices.
    #[garde(custom(image_url_opt))]
    pub banner_mobile_url: Option<String>,
    /// Banner image URL.
    #[garde(custom(image_url_opt))]
    pub banner_url: Option<String>,
    /// Bluesky profile URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub bluesky_url: Option<String>,
    /// City where the group is located.
    #[garde(custom(trimmed_non_empty_opt), length(max = MAX_LEN_S))]
    pub city: Option<String>,
    /// ISO country code.
    #[garde(custom(trimmed_non_empty_opt), length(max = MAX_LEN_COUNTRY_CODE))]
    pub country_code: Option<String>,
    /// Full country name.
    #[garde(custom(trimmed_non_empty_opt), length(max = MAX_LEN_S))]
    pub country_name: Option<String>,
    /// Short description for group listings and previews.
    #[garde(custom(trimmed_non_empty_opt), length(max = MAX_LEN_DESCRIPTION_SHORT))]
    pub description_short: Option<String>,
    /// Additional links as key-value pairs.
    #[garde(custom(url_map_values))]
    pub extra_links: Option<BTreeMap<String, String>>,
    /// Whether the group collects paid tickets outside the platform.
    #[serde(default)]
    #[garde(skip)]
    pub external_payments_enabled: Option<bool>,
    /// Legal name of the organization collecting paid tickets outside the
    /// platform. A blank value clears the stored name; an omitted field keeps it.
    #[serde(default)]
    #[garde(length(max = MAX_LEN_ENTITY_NAME))]
    pub external_payments_seller_display_name: Option<String>,
    /// Facebook profile URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub facebook_url: Option<String>,
    /// Flickr profile URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub flickr_url: Option<String>,
    /// GitHub organization URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub github_url: Option<String>,
    /// Instagram profile URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub instagram_url: Option<String>,
    /// Latitude coordinate of the group location.
    #[garde(custom(valid_latitude))]
    pub latitude: Option<f64>,
    /// `LinkedIn` profile URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub linkedin_url: Option<String>,
    /// URL to the group logo shown in dark mode in place of `logo_url`. On
    /// its own, without `logo_url`, it is ignored.
    #[garde(custom(image_url_opt))]
    pub logo_dark_url: Option<String>,
    /// Longitude coordinate of the group location.
    #[garde(custom(valid_longitude))]
    pub longitude: Option<f64>,
    /// URL to the group logo.
    #[garde(custom(image_url_opt))]
    pub logo_url: Option<String>,
    /// URL to the group's Open Graph image.
    #[garde(custom(image_url_opt))]
    pub og_image_url: Option<String>,
    /// Optional parent group.
    #[garde(skip)]
    pub parent_group_id: Option<Uuid>,
    /// Whether the parent group field was submitted.
    #[garde(skip)]
    pub parent_group_id_present: Option<bool>,
    /// Payments recipient configuration for the group.
    #[garde(custom(valid_payment_recipient))]
    pub payment_recipient: Option<GroupPaymentRecipient>,
    /// Provider validation bound to the payment state used by this update.
    #[serde(default, rename = "_payment_validation", skip_deserializing)]
    #[garde(skip)]
    pub payment_validation: Option<PaymentConfigurationValidation>,
    /// Gallery of photo URLs.
    #[garde(custom(image_url_vec))]
    pub photos_urls: Option<Vec<String>>,
    /// Region this group belongs to.
    #[garde(skip)]
    pub region_id: Option<Uuid>,
    /// Slack workspace URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub slack_url: Option<String>,
    /// Admin-managed URL-friendly identifier for this group.
    #[garde(custom(valid_group_pretty_slug))]
    pub slug_pretty: Option<String>,
    /// State/province where the group is located.
    #[garde(custom(trimmed_non_empty_opt), length(max = MAX_LEN_S))]
    pub state: Option<String>,
    /// Tags associated with the group.
    #[garde(custom(trimmed_non_empty_tag_vec))]
    pub tags: Option<Vec<String>>,
    /// Twitter profile URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub twitter_url: Option<String>,
    /// UTM campaigns accepted for the group event page views.
    #[garde(custom(utm_value_vec))]
    pub utm_campaigns: Option<Vec<String>>,
    /// UTM mediums accepted for the group event page views in addition to the
    /// default ones.
    #[garde(custom(utm_value_vec))]
    pub utm_mediums: Option<Vec<String>>,
    /// Whether the UTM lists were submitted. Omitted lists are cleared when
    /// set, and every list is kept when unset.
    #[garde(skip)]
    pub utm_present: Option<bool>,
    /// UTM sources accepted for the group event page views.
    #[garde(custom(utm_value_vec))]
    pub utm_sources: Option<Vec<String>>,
    /// Group website URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub website_url: Option<String>,
    /// `WeChat` URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub wechat_url: Option<String>,
    /// `YouTube` channel URL.
    #[garde(custom(web_url_opt), length(max = MAX_LEN_L))]
    pub youtube_url: Option<String>,
}

#[cfg(test)]
mod tests {
    use garde::Validate;
    use uuid::Uuid;

    use super::GroupInput;

    #[test]
    fn test_group_input_validation_accepts_dark_images() {
        let group = GroupInput {
            banner_dark_url: Some("https://example.test/banner-dark.png".to_string()),
            banner_mobile_dark_url: Some("https://example.test/banner-mobile-dark.png".to_string()),
            logo_dark_url: Some("/images/logo-dark.png".to_string()),
            ..sample_group_input()
        };

        assert!(group.validate().is_ok());
    }

    #[test]
    fn test_group_input_validation_rejects_invalid_dark_images() {
        // Setup cases: (case, group, invalid field)
        let cases = [
            (
                "invalid dark banner URL",
                GroupInput {
                    banner_dark_url: Some("not-a-url".to_string()),
                    ..sample_group_input()
                },
                "banner_dark_url",
            ),
            (
                "invalid dark mobile banner URL",
                GroupInput {
                    banner_mobile_dark_url: Some("not-a-url".to_string()),
                    ..sample_group_input()
                },
                "banner_mobile_dark_url",
            ),
            (
                "blank dark logo URL",
                GroupInput {
                    logo_dark_url: Some("  ".to_string()),
                    ..sample_group_input()
                },
                "logo_dark_url",
            ),
        ];

        for (case, group, field) in cases {
            // Check only the dark image field is rejected
            let report = group.validate().expect_err(case);
            let fields: Vec<String> = report.iter().map(|(path, _)| path.to_string()).collect();
            assert_eq!(fields, [field], "{case}");
        }
    }

    // Helpers.

    /// Returns a valid group input with only the required fields.
    fn sample_group_input() -> GroupInput {
        GroupInput {
            category_id: Uuid::new_v4(),
            description: "Group description".to_string(),
            name: "Group".to_string(),
            ..GroupInput::default()
        }
    }
}
