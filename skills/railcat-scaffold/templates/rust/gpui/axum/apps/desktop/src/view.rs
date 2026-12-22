use std::{sync::Arc, time::Duration};

use app_core::health::HealthStatus;
use gpui_kit::component::{ActiveTheme as _, label::Label, tag::Tag};
use gpui_kit::{
    Context, InteractiveElement as _, IntoElement, ParentElement as _, Render, Role,
    StatefulInteractiveElement as _, Styled as _, TestSupportExt as _, Window, div,
};

/// A blocking health request.
pub type Fetch = Arc<dyn Fn() -> HealthStatus + Send + Sync>;

const INTERVAL: Duration = Duration::from_secs(5);

pub struct MainView {
    /// `None` until the first answer.
    status: Option<HealthStatus>,
}

impl MainView {
    /// Asks the server now and then every `INTERVAL`, off the UI thread, until the view is dropped.
    pub fn new(fetch: Fetch, cx: &mut Context<Self>) -> Self {
        cx.spawn(async move |view, cx| {
            loop {
                let fetch = fetch.clone();
                let status = cx.background_executor().spawn(async move { fetch() }).await;
                let updated = view.update(cx, |view, cx| {
                    view.status = Some(status);
                    cx.notify();
                });
                if updated.is_err() {
                    break;
                }
                cx.background_executor().timer(INTERVAL).await;
            }
        })
        .detach();
        Self { status: None }
    }
}

impl Render for MainView {
    fn render(&mut self, _: &mut Window, cx: &mut Context<Self>) -> impl IntoElement {
        let status = self.status.map_or("...", HealthStatus::as_str);

        div()
            .size_full()
            .flex()
            .flex_col()
            .items_center()
            .justify_center()
            .gap_3()
            .bg(cx.theme().background)
            .text_color(cx.theme().foreground)
            .child(Label::new("Server health"))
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
    use std::sync::Arc;
    use std::sync::atomic::{AtomicBool, Ordering};

    use app_core::health::HealthStatus;
    use gpui_kit::test::TestWindowExt as _;
    use gpui_kit::{AnyWindowHandle, AppContext as _, TestAppContext, WindowOptions};

    use super::{Fetch, INTERVAL, MainView};

    async fn open(fetch: Fetch, cx: &mut TestAppContext) -> AnyWindowHandle {
        cx.update(|cx| {
            gpui_kit::init(cx);
            crate::theme::apply(cx);
        });
        let (window, _view) = cx
            .update(|cx| {
                gpui_kit::open_window(WindowOptions::default(), cx, |_, cx| {
                    cx.new(|cx| MainView::new(fetch, cx))
                })
            })
            .await
            .expect("open the test window");
        cx.run_until_parked();
        window
    }

    fn assert_shows(window: AnyWindowHandle, expected: &str, cx: &mut TestAppContext) {
        cx.update_window(window, |_, window, cx| {
            window.render_frame(cx);
            let status = window.find("status");
            assert!(status.visible());
            assert_eq!(status.label(), Some(expected));
        })
        .expect("window is open");
    }

    #[gpui_kit::test]
    async fn follows_the_server_as_it_stops(cx: &mut TestAppContext) {
        let up = Arc::new(AtomicBool::new(true));
        let server = up.clone();
        let window = open(
            Arc::new(move || HealthStatus::from_ok(server.load(Ordering::SeqCst))),
            cx,
        )
        .await;
        assert_shows(window, "UP", cx);

        up.store(false, Ordering::SeqCst);
        cx.executor().advance_clock(INTERVAL);
        cx.run_until_parked();
        assert_shows(window, "DOWN", cx);
    }

    #[gpui_kit::test]
    async fn shows_down_for_an_unreachable_server(cx: &mut TestAppContext) {
        // Nothing listens on port 1: the real client gets a refused connection.
        let window = open(Arc::new(|| crate::api::health("http://127.0.0.1:1")), cx).await;
        assert_shows(window, "DOWN", cx);
    }
}
