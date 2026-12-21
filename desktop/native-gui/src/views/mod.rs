pub mod hardware_settings;
pub mod local_reports;
pub mod outbox_sync;
pub mod stock;
pub mod warung_pos;

use crate::state::{ActiveRoute, AppState, Message};
use crate::theme::{
    canvas_style, elevated_card_style, primary_button_style, secondary_button_style,
    status_banner_style, surface_card_style,
};
use iced::widget::{button, column, container, row, scrollable, text, Space};
use iced::{Alignment, Element, Length};

pub fn view(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();

    let nav_tab = |label: &'static str, route: ActiveRoute| {
        let active = state.route == route;
        button(text(label).size(13))
            .padding([8, 12])
            .style(secondary_button_style(state.theme, active))
            .on_press(Message::Navigate(route))
    };

    let outbox_badge = if state.outbox_summary.queued_count + state.outbox_summary.conflict_count > 0
    {
        format!(
            "Sinkron ({}/{})",
            state.outbox_summary.queued_count, state.outbox_summary.conflict_count
        )
    } else {
        "Sinkron [F8]".to_string()
    };

    let header = container(
        row![
            column![
                text(&state.store_info.store_name).size(16),
                text(format!(
                    "{} | {}",
                    state
                        .active_scope
                        .as_ref()
                        .map(|s| s.outlet_name.as_str())
                        .filter(|s| !s.is_empty())
                        .unwrap_or("Mode Lokal"),
                    state.renderer_decision.backend.display_label()
                ))
                .size(11)
                .color(p.text_muted),
            ]
            .spacing(2),
            Space::with_width(12),
            nav_tab("Kasir [F1]", ActiveRoute::WarungPos),
            nav_tab("Stok [F2]", ActiveRoute::Stock),
            nav_tab("Laporan [F3]", ActiveRoute::LocalReports),
            button(text(outbox_badge).size(13))
                .padding([8, 12])
                .style(secondary_button_style(
                    state.theme,
                    state.route == ActiveRoute::OutboxSync
                ))
                .on_press(Message::Navigate(ActiveRoute::OutboxSync)),
            nav_tab("Perangkat [F10]", ActiveRoute::HardwareSettings),
            Space::with_width(Length::Fill),
            button(text(state.theme.label()).size(12))
                .padding([7, 10])
                .style(secondary_button_style(state.theme, false))
                .on_press(Message::ToggleTheme),
        ]
        .spacing(8)
        .align_y(Alignment::Center),
    )
    .width(Length::Fill)
    .padding([10, 14])
    .style(surface_card_style(state.theme));

    let mut root_col = column![header].spacing(10).padding(12);

    if let Some(banner) = &state.banner {
        root_col = root_col.push(
            container(text(&banner.text).size(13))
                .width(Length::Fill)
                .padding([8, 12])
                .style(status_banner_style(state.theme, banner.is_error)),
        );
    }

    let body: Element<'_, Message> = if let Some(preview) = &state.receipt_preview {
        receipt_preview_modal(state, preview)
    } else {
        match state.route {
            ActiveRoute::WarungPos => warung_pos::view(state),
            ActiveRoute::Stock => stock::view(state),
            ActiveRoute::LocalReports => local_reports::view(state),
            ActiveRoute::OutboxSync => outbox_sync::view(state),
            ActiveRoute::HardwareSettings => hardware_settings::view(state),
        }
    };

    root_col = root_col.push(container(body).width(Length::Fill).height(Length::Fill));

    container(root_col)
        .width(Length::Fill)
        .height(Length::Fill)
        .style(canvas_style(state.theme))
        .into()
}

fn receipt_preview_modal<'a>(
    state: &'a AppState,
    preview: &'a crate::receipt::ThermalReceiptPreview,
) -> Element<'a, Message> {
    let p = state.theme.palette();
    let lines_col = preview.lines.iter().fold(column![].spacing(2), |col, line| {
        col.push(
            text(line)
                .size(13)
                .font(iced::Font::MONOSPACE)
                .color(p.text),
        )
    });

    let card = container(
        column![
            row![
                column![
                    text(format!("Pratinjau Struk {}", preview.receipt_code)).size(16),
                    text(format!(
                        "Lebar {} kolom ESC/POS — Siap cetak thermal",
                        preview.columns
                    ))
                    .size(12)
                    .color(p.text_muted),
                ]
                .spacing(2),
                Space::with_width(Length::Fill),
                button(text("Cetak Struk").size(13))
                    .padding([8, 14])
                    .style(primary_button_style(state.theme))
                    .on_press(Message::PrintPreviewReceipt),
                button(text("Tutup [Esc]").size(13))
                    .padding([8, 14])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::CloseReceiptPreview),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            container(scrollable(lines_col).height(Length::Fill))
                .width(Length::Fill)
                .height(Length::Fill)
                .padding(14)
                .style(elevated_card_style(state.theme)),
        ]
        .spacing(12),
    )
    .max_width(540)
    .height(Length::Fill)
    .padding(16)
    .style(surface_card_style(state.theme));

    container(card)
        .width(Length::Fill)
        .height(Length::Fill)
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .into()
}
