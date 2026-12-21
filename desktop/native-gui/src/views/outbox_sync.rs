use crate::state::{AppState, Message};
use crate::theme::{
    danger_button_style, elevated_card_style, format_rupiah, input_style, primary_button_style,
    secondary_button_style, surface_card_style,
};
use iced::widget::{button, checkbox, column, container, row, scrollable, text, text_input, Space};
use iced::{Alignment, Element, Length};
use pos_core::outbox::OutboxStatus;

pub fn view(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();
    let has_session = state.sync.has_sync_session();

    let auth_panel = if has_session {
        let scope_desc = state
            .active_scope
            .as_ref()
            .map(|s| format!("{} — {} ({})", s.tenant_name, s.outlet_name, s.username))
            .unwrap_or_else(|| "Sesi aktif tersimpan di OS Credential Vault".to_string());

        container(
            column![
                row![
                    column![
                        text("Sesi Sinkronisasi Aktif").size(15),
                        text(scope_desc).size(12).color(p.text_muted),
                    ]
                    .spacing(2)
                    .width(Length::Fill),
                    button(text(if state.sync_busy { "Memproses..." } else { "Sinkron Sekarang [F9]" }).size(13))
                        .padding([8, 14])
                        .style(primary_button_style(state.theme))
                        .on_press(Message::TriggerSyncNow),
                    button(text("Logout").size(13))
                        .padding([8, 14])
                        .style(danger_button_style(state.theme))
                        .on_press(Message::RequestLogout),
                ]
                .spacing(8)
                .align_y(Alignment::Center),
                row![
                    text("Buka Shift Kasir (Modal Awal):").size(13),
                    text_input("0", &state.shift_starting_cash)
                        .on_input(Message::ShiftStartingCashChanged)
                        .on_submit(Message::SubmitOpenShift)
                        .padding(7)
                        .size(13)
                        .style(input_style(state.theme))
                        .width(Length::Fixed(160.0)),
                    button(text("Buka Shift").size(13))
                        .padding([7, 14])
                        .style(secondary_button_style(state.theme, false))
                        .on_press(Message::SubmitOpenShift),
                ]
                .spacing(8)
                .align_y(Alignment::Center),
            ]
            .spacing(10),
        )
        .width(Length::Fill)
        .padding(12)
        .style(elevated_card_style(state.theme))
    } else {
        container(
            column![
                text("Login Sinkronisasi Server (OS Credential Vault)").size(15),
                text(format!("Server: {}", state.config.server_url))
                    .size(12)
                    .color(p.text_muted),
                row![
                    text_input("Username", &state.login_username)
                        .on_input(Message::LoginUsernameChanged)
                        .padding(8)
                        .size(13)
                        .style(input_style(state.theme))
                        .width(Length::FillPortion(2)),
                    text_input("PIN Kasir/Owner", &state.login_pin)
                        .on_input(Message::LoginPinChanged)
                        .on_submit(Message::SubmitLogin)
                        .secure(true)
                        .padding(8)
                        .size(13)
                        .style(input_style(state.theme))
                        .width(Length::FillPortion(2)),
                    button(text(if state.sync_busy { "Masuk..." } else { "Login & Tarik Katalog" }).size(13))
                        .padding([8, 16])
                        .style(primary_button_style(state.theme))
                        .on_press(Message::SubmitLogin),
                ]
                .spacing(8)
                .align_y(Alignment::Center),
            ]
            .spacing(8),
        )
        .width(Length::Fill)
        .padding(12)
        .style(elevated_card_style(state.theme))
    };

    let summary_bar = row![
        text(format!(
            "Outbox — Antre: {} | Konflik: {} | Dead-Letter: {} | Tersinkron: {}",
            state.outbox_summary.queued_count,
            state.outbox_summary.conflict_count,
            state.outbox_summary.dead_letter_count,
            state.outbox_summary.synced_count
        ))
        .size(13),
        Space::with_width(Length::Fill),
        checkbox("Tampilkan yang sudah synced", state.include_synced_outbox)
            .on_toggle(Message::ToggleIncludeSynced)
            .size(16),
    ]
    .align_y(Alignment::Center);

    let list: Element<'_, Message> = if state.outbox_entries.is_empty() {
        container(
            text("Antrean outbox kosong.")
                .size(13)
                .color(p.text_muted),
        )
        .padding(16)
        .width(Length::Fill)
        .style(elevated_card_style(state.theme))
        .into()
    } else {
        let rows = state.outbox_entries.iter().fold(column![].spacing(6), |col, entry| {
            let status_color = match entry.status {
                OutboxStatus::Synced => p.success,
                OutboxStatus::Conflict | OutboxStatus::DeadLetter => p.danger,
                _ => p.warning,
            };

            let mut actions = row![].spacing(6);
            if matches!(
                entry.status,
                OutboxStatus::Conflict | OutboxStatus::DeadLetter | OutboxStatus::Queued
            ) {
                actions = actions.push(
                    button(text("Requeue").size(11))
                        .padding([5, 10])
                        .style(secondary_button_style(state.theme, false))
                        .on_press(Message::RequeueOutboxEntry(entry.checkout_key.clone())),
                );
            }
            if entry.status != OutboxStatus::Synced {
                actions = actions.push(
                    button(text("Hapus").size(11))
                        .padding([5, 10])
                        .style(danger_button_style(state.theme))
                        .on_press(Message::DeleteOutboxEntry(entry.checkout_key.clone())),
                );
            }

            let err_line = entry
                .last_error
                .as_deref()
                .map(|e| format!(" | Error: {e}"))
                .unwrap_or_default();

            col.push(
                container(
                    row![
                        column![
                            text(format!(
                                "{} — {} ({})",
                                entry.offline_receipt_code,
                                format_rupiah(entry.receipt_snapshot.total),
                                entry.status.as_str()
                            ))
                            .size(13)
                            .color(status_color),
                            text(format!(
                                "Percobaan: {} | {}{err_line}",
                                entry.attempts, entry.created_at
                            ))
                            .size(11)
                            .color(p.text_muted),
                        ]
                        .spacing(2)
                        .width(Length::Fill),
                        actions,
                    ]
                    .spacing(8)
                    .align_y(Alignment::Center),
                )
                .padding(10)
                .style(elevated_card_style(state.theme)),
            )
        });

        scrollable(rows).height(Length::Fill).into()
    };

    container(
        column![auth_panel, summary_bar, list]
            .spacing(12)
            .width(Length::Fill)
            .height(Length::Fill),
    )
    .width(Length::Fill)
    .height(Length::Fill)
    .padding(14)
    .style(surface_card_style(state.theme))
    .into()
}
