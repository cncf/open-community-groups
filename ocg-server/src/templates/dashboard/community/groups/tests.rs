use askama::Template;
use uuid::Uuid;

use crate::{
    test_util::{element_html_with, normalize_whitespace},
    types::{
        group::GroupSummary,
        pagination::NavigationLinks,
        tests::{sample_group_full, sample_group_summary},
    },
};

use super::{ListPage, UpdatePage};

#[test]
fn test_list_page_offers_group_page_only_when_public() {
    // Setup the cases: community state, group state and expected disabled reason
    let cases = [
        ("active community and group", true, true, None),
        ("inactive group", true, false, Some("Group must be active")),
        (
            "inactive community",
            false,
            true,
            Some("Community must be active"),
        ),
        (
            "inactive community and group",
            false,
            false,
            Some("Community must be active"),
        ),
    ];

    for (label, community_active, group_active, expected_reason) in cases {
        // Setup a list page with one group in the given states
        let group_id = Uuid::new_v4();
        let page = ListPage {
            can_manage_groups: true,
            community_active,
            groups: vec![GroupSummary {
                active: group_active,
                ..sample_group_summary(group_id)
            }],
            navigation_links: NavigationLinks::default(),
            total: 1,

            offset: None,
            ts_query: None,
        };

        // Render the page
        let html = page.render().unwrap();

        // Check the group page control is a link or a disabled button with the reason
        let control = element_html_with(&html, "aria-label=\"View group page: Test Group\"");
        if let Some(reason) = expected_reason {
            assert!(
                control.starts_with("<button disabled"),
                "{label}: {control}"
            );
            assert!(
                control.contains(&format!("title=\"{reason}\"")),
                "{label}: {control}"
            );
        } else {
            assert!(
                control.starts_with("<a href=\"/test-community/group/"),
                "{label}: {control}"
            );
            assert!(!control.contains("title="), "{label}: {control}");
        }
    }
}

#[test]
fn test_update_page_renders_group_id_in_details() {
    // Setup page for one group
    let community_id = Uuid::new_v4();
    let group_id = Uuid::new_v4();
    let page = UpdatePage {
        can_manage_groups: true,
        categories: vec![],
        group: sample_group_full(community_id, group_id),
        has_child_links: false,
        parent_options: vec![],
        regions: vec![],
    };

    // Render the page
    let html = normalize_whitespace(&page.render().unwrap());

    // Check the details title shows the group id
    assert!(html.contains("(ID: "));
    assert!(html.contains(&format!(">{group_id}</span>)")));
}
