use app_core::health::HealthStatus;
use gpui_kit::component::{ActiveTheme as _, label::Label, tag::Tag};
use gpui_kit::{
    Context, InteractiveElement as _, IntoElement, ParentElement as _, Render, Role,
    StatefulInteractiveElement as _, Styled as _, TestSupportExt as _, Window, div,
};

pub struct MainView {
    status: HealthStatus,
}

impl MainView {
    pub const fn new(status: HealthStatus) -> Self {
        Self { status }
    }
}

impl Render for MainView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let status = self.status.as_str();

        div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap_3()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .child(Label::new("Health"))
            .child(
                div()
                    .id("status")
                    .role(Role::Status)
                    .test_support()
                    .aria_label(status)
                    .child(Tag::primary().child(status)),
            )
    }
}

#[cfg(test)]
mod tests {
    use app_core::health::HealthStatus;
    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{AppContext as _, TestAppContext, WindowOptions};

    use super::MainView;

    #[gpui_kit::test]
    async fn shows_the_health_status_from_core(cx: &mut TestAppContext) {
        cx.update(|cx| {
            gpui_kit::init(cx);
            crate::theme::apply(cx);
        });
        let (window, _view) = cx
            .update(|cx| {
                gpui_kit::open_window(WindowOptions::default(), cx, |_, cx| {
                    cx.new(|_| MainView::new(HealthStatus::Down))
                })
            })
            .await
            .expect("open the test window");

        cx.update_window(window, |_, window, cx| {
            window.render_frame(cx);
            let status = window.find("status");
            assert!(status.visible());
            assert_eq!(status.label(), Some("DOWN"));
        })
        .expect("window is open");
    }
}
