pub mod hardware_settings;
pub mod local_reports;
pub mod outbox_sync;
pub mod stock;
pub mod warung_pos;

use crate::state::{kiosk_pin_input_id, ActiveRoute, AppState, KioskExitModal, Message};
use crate::theme::{
    canvas_style, danger_button_style, elevated_card_style, input_style, primary_button_style,
    secondary_button_style, status_banner_style, surface_card_style, warning_banner_style,
};
use iced::widget::{button, column, container, row, scrollable, text, text_input, Space};
use iced::{Alignment, Element, Length};

pub fn view(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();

    let nav_tab = |label: &'static str, route: ActiveRoute| {
        let active = state.route == route;
        button(text(label).size(12))
            .padding([6, 9])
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

    let outlet_label = state
        .active_scope
        .as_ref()
        .map(|s| s.outlet_name.as_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("Lokal");

    let theme_label = match state.theme {
        crate::theme::ThemeMode::ObsidianDark => "Terang",
        crate::theme::ThemeMode::NeutralSlateLight => "Gelap",
    };

    let header = container(
        row![
            column![
                text(&state.store_info.store_name).size(14),
                text(format!(
                    "{outlet_label} | Mode Terminal Kasir Offline | {}",
                    state.renderer_decision.backend.display_label()
                ))
                .size(11)
                .color(p.text_muted),
            ]
            .spacing(1)
            .width(Length::Shrink),
            Space::with_width(8),
            nav_tab("Kasir [F1]", ActiveRoute::WarungPos),
            nav_tab("Stok [F2]", ActiveRoute::Stock),
            nav_tab("Laporan [F3]", ActiveRoute::LocalReports),
            button(text(outbox_badge).size(12))
                .padding([6, 9])
                .style(secondary_button_style(
                    state.theme,
                    state.route == ActiveRoute::OutboxSync
                ))
                .on_press(Message::Navigate(ActiveRoute::OutboxSync)),
            nav_tab("Perangkat [F11]", ActiveRoute::HardwareSettings),
            Space::with_width(Length::Fill),
            button(text(theme_label).size(12))
                .padding([6, 9])
                .style(secondary_button_style(state.theme, false))
                .on_press(Message::ToggleTheme),
        ]
        .spacing(6)
        .align_y(Alignment::Center),
    )
    .width(Length::Fill)
    .padding([8, 10])
    .style(surface_card_style(state.theme));

    let mut root_col = column![header].spacing(6).padding(8);

    if state.restart_required_notice {
        root_col = root_col.push(
            container(
                text("Restart diperlukan untuk menerapkan perubahan mode renderer.")
                    .size(12)
                    .color(p.warning),
            )
            .width(Length::Fill)
            .padding([6, 10])
            .style(warning_banner_style(state.theme)),
        );
    }

    if let Some(banner) = &state.banner {
        root_col = root_col.push(
            container(text(&banner.text).size(12))
                .width(Length::Fill)
                .padding([6, 10])
                .style(status_banner_style(state.theme, banner.is_error)),
        );
    }

    let body: Element<'_, Message> = if let Some(kiosk_modal) = &state.kiosk_exit_modal {
        kiosk_exit_modal_view(state, kiosk_modal)
    } else if let Some(pending_count) = state.logout_confirm_pending_count {
        logout_confirm_modal_view(state, pending_count)
    } else if let Some(preview) = &state.receipt_preview {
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

fn kiosk_exit_modal_view<'a>(
    state: &'a AppState,
    modal: &'a KioskExitModal,
) -> Element<'a, Message> {
    let p = state.theme.palette();

    let mut content = column![
        text("Keluar dari Mode Terminal Kasir Offline").size(16),
        text(if modal.pin_configured {
            "Masukkan PIN keluar kiosk untuk menutup aplikasi dengan aman (checkpoint SQLite WAL dijalankan otomatis)."
        } else {
            "PIN keluar kiosk belum diatur. Konfirmasi untuk menutup aplikasi dengan aman (checkpoint SQLite WAL dijalankan otomatis)."
        })
        .size(13)
        .color(p.text_muted),
    ]
    .spacing(10);

    if modal.pin_configured {
        content = content.push(
            text_input("PIN keluar kiosk...", &modal.pin_input)
                .id(kiosk_pin_input_id())
                .on_input(Message::KioskPinInputChanged)
                .on_submit(Message::SubmitKioskPinExit)
                .secure(true)
                .padding([9, 12])
                .size(14)
                .style(input_style(state.theme))
                .width(Length::Fill),
        );
    }

    if let Some(err) = &modal.error {
        content = content.push(text(err).size(12).color(p.danger));
    }

    let action_label = if modal.pin_configured {
        "Verifikasi & Keluar"
    } else {
        "Keluar Aplikasi"
    };

    content = content.push(
        row![
            Space::with_width(Length::Fill),
            button(text("Batal [Esc]").size(13))
                .padding([8, 14])
                .style(secondary_button_style(state.theme, false))
                .on_press(Message::CloseKioskPinModal),
            button(text(action_label).size(13))
                .padding([8, 16])
                .style(danger_button_style(state.theme))
                .on_press(Message::SubmitKioskPinExit),
        ]
        .spacing(8),
    );

    let card = container(content)
        .max_width(440)
        .padding(18)
        .style(surface_card_style(state.theme));

    container(card)
        .width(Length::Fill)
        .height(Length::Fill)
        .center_x(Length::Fill)
        .center_y(Length::Fill)
        .into()
}

fn logout_confirm_modal_view<'a>(state: &'a AppState, pending_count: usize) -> Element<'a, Message> {
    let p = state.theme.palette();

    let card = container(
        column![
            text("Konfirmasi Logout — Outbox Belum Tersinkron").size(16),
            text(format!(
                "Terdapat {pending_count} transaksi offline yang belum tersinkron di seluruh akun/outlet pada perangkat ini. Jika logout sekarang, transaksi tetap tersimpan di SQLite lokal namun tidak akan terkirim hingga akun terkait login kembali."
            ))
            .size(13)
            .color(p.warning),
            row![
                Space::with_width(Length::Fill),
                button(text("Batal [Esc]").size(13))
                    .padding([8, 14])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::CancelLogout),
                button(text("Tetap Logout").size(13))
                    .padding([8, 16])
                    .style(danger_button_style(state.theme))
                    .on_press(Message::ConfirmLogout),
            ]
            .spacing(8),
        ]
        .spacing(12),
    )
    .max_width(460)
    .padding(18)
    .style(surface_card_style(state.theme));

    container(card)
        .width(Length::Fill)
        .height(Length::Fill)
        .center_x(Length::Fill)
        .center_y(Length::Fill)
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
