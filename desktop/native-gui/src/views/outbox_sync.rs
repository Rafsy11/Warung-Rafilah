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
    let pending_all = state.pending_outbox_all_scopes_count();
    let logout_blocked = pending_all > 0;

    let daily_strip = if let Some(report) = &state.local_report {
        container(
            row![
                kpi_cell("Tanggal WIB", report.date_wib.clone(), p.text),
                kpi_cell("Transaksi Hari Ini", report.tx_count.to_string(), p.text),
                kpi_cell(
                    "Total Tunai",
                    format_rupiah(report.total_cash_sales),
                    p.accent_text
                ),
                kpi_cell(
                    "Total Diskon",
                    format_rupiah(report.total_discount),
                    p.text
                ),
                kpi_cell("Tertunda", pending_all.to_string(), if pending_all > 0 { p.warning } else { p.success }),
            ]
            .spacing(12),
        )
        .width(Length::Fill)
        .padding(10)
        .style(elevated_card_style(state.theme))
    } else {
        container(
            row![
                kpi_cell("Transaksi Hari Ini", "0".to_string(), p.text),
                kpi_cell("Total Tunai", format_rupiah(0.0), p.accent_text),
                kpi_cell("Tertunda", pending_all.to_string(), if pending_all > 0 { p.warning } else { p.success }),
            ]
            .spacing(12),
        )
        .width(Length::Fill)
        .padding(10)
        .style(elevated_card_style(state.theme))
    };

    let auth_panel = if has_session {
        let scope_desc = state
            .active_scope
            .as_ref()
            .map(|s| format!("{} — {} ({})", s.tenant_name, s.outlet_name, s.username))
            .unwrap_or_else(|| "Sesi aktif tersimpan di OS Credential Vault".to_string());

        let logout_btn = if logout_blocked {
            button(text("Logout (Terkunci)").size(12))
                .padding([7, 12])
                .style(secondary_button_style(state.theme, false))
                .on_press(Message::RequestLogout)
        } else {
            button(text("Logout").size(12))
                .padding([7, 12])
                .style(danger_button_style(state.theme))
                .on_press(Message::RequestLogout)
        };

        let mut panel_col = column![row![
            column![
                text("Sesi Sinkronisasi Aktif").size(14),
                text(scope_desc).size(11).color(p.text_muted),
            ]
            .spacing(2)
            .width(Length::Fill),
            button(
                text(if state.sync_busy {
                    "Memproses..."
                } else {
                    "Sinkron Sekarang [F9]"
                })
                .size(12)
            )
            .padding([7, 12])
            .style(primary_button_style(state.theme))
            .on_press(Message::TriggerSyncNow),
            button(text("Ekspor JSON").size(12))
                .padding([7, 12])
                .style(secondary_button_style(state.theme, false))
                .on_press(Message::ExportOutboxJson),
            logout_btn,
        ]
        .spacing(8)
        .align_y(Alignment::Center)]
        .spacing(6);

        if logout_blocked {
            panel_col = panel_col.push(
                text(format!(
                    "Sinkronkan {pending_all} transaksi offline tertunda sebelum logout."
                ))
                .size(11)
                .color(p.warning),
            );
        }

        container(panel_col)
            .width(Length::Fill)
            .padding(10)
            .style(elevated_card_style(state.theme))
    } else {
        let locked_username: Option<&str> = if pending_all > 0 {
            state
                .active_scope
                .as_ref()
                .map(|s| s.username.trim())
                .filter(|u| !u.is_empty())
        } else {
            None
        };

        let user_widget: Element<'_, Message> = if let Some(locked) = locked_username {
            container(text(locked).size(12).color(p.text))
                .padding([8, 10])
                .width(Length::FillPortion(2))
                .style(surface_card_style(state.theme))
                .into()
        } else {
            text_input("Username", &state.login_username)
                .on_input(Message::LoginUsernameChanged)
                .padding(8)
                .size(12)
                .style(input_style(state.theme))
                .width(Length::FillPortion(2))
                .into()
        };

        let mut panel_col = column![
            text("Re-Autentikasi Sinkronisasi Server (OS Credential Vault)").size(14),
            text(format!("Server: {}", state.config.server_url))
                .size(11)
                .color(p.text_muted),
            row![
                user_widget,
                text_input("PIN Kasir/Owner", &state.login_pin)
                    .on_input(Message::LoginPinChanged)
                    .on_submit(Message::SubmitLogin)
                    .secure(true)
                    .padding(8)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
                button(
                    text(if state.sync_busy {
                        "Masuk..."
                    } else {
                        "Masuk & Sinkronkan"
                    })
                    .size(12)
                )
                .padding([8, 14])
                .style(primary_button_style(state.theme))
                .on_press(Message::SubmitLogin),
                button(text("Ekspor JSON").size(12))
                    .padding([8, 12])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::ExportOutboxJson),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
        ]
        .spacing(6);

        if locked_username.is_some() {
            panel_col = panel_col.push(
                text("Akun dikunci ke pemilik antrean agar transaksi offline tidak hilang.")
                    .size(11)
                    .color(p.warning),
            );
        }

        container(panel_col)
            .width(Length::Fill)
            .padding(10)
            .style(elevated_card_style(state.theme))
    };

    let summary_bar = row![
        text(format!(
            "Antrean — Antre: {} | Konflik: {} | Dead-Letter: {} | Tersinkron: {}",
            state.outbox_summary.queued_count,
            state.outbox_summary.conflict_count,
            state.outbox_summary.dead_letter_count,
            state.outbox_summary.synced_count
        ))
        .size(12),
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
            actions = actions.push(
                button(text("Cetak Ulang").size(11))
                    .padding([5, 10])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::ReprintOutboxEntry(entry.checkout_key.clone())),
            );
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
        column![daily_strip, auth_panel, summary_bar, list]
            .spacing(10)
            .width(Length::Fill)
            .height(Length::Fill),
    )
    .width(Length::Fill)
    .height(Length::Fill)
    .padding(12)
    .style(surface_card_style(state.theme))
    .into()
}

fn kpi_cell<'a>(label: &'a str, value: String, color: iced::Color) -> Element<'a, Message> {
    column![text(label).size(11).color(iced::Color::from_rgb8(148, 163, 184)), text(value).size(14).color(color)]
        .spacing(2)
        .width(Length::FillPortion(1))
        .into()
}
