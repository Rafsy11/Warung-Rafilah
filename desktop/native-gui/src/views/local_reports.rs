use crate::state::{AppState, Message};
use crate::theme::{elevated_card_style, format_rupiah, secondary_button_style, surface_card_style};
use iced::widget::{button, column, container, row, scrollable, text, Space};
use iced::{Alignment, Element, Length};

pub fn view(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();

    let header = row![
        text("Laporan Harian Lokal (WIB +07:00)").size(16),
        Space::with_width(Length::Fill),
        button(text("Muat Ulang").size(13))
            .padding([7, 12])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::RefreshLocalReport),
    ]
    .align_y(Alignment::Center);

    let body: Element<'_, Message> = if let Some(report) = &state.local_report {
        let kpi_strip = container(
            row![
                kpi_cell("Tanggal WIB", report.date_wib.clone(), p.text),
                kpi_cell("Total Transaksi", report.tx_count.to_string(), p.text),
                kpi_cell(
                    "Penjualan Tunai",
                    format_rupiah(report.total_cash_sales),
                    p.accent_text
                ),
                kpi_cell(
                    "Total Diskon",
                    format_rupiah(report.total_discount),
                    p.text
                ),
                kpi_cell(
                    "Outbox (Q / S / C)",
                    format!(
                        "{} / {} / {}",
                        report.queued_count, report.synced_count, report.conflict_count
                    ),
                    p.text
                ),
            ]
            .spacing(16),
        )
        .width(Length::Fill)
        .padding(12)
        .style(elevated_card_style(state.theme));

        let tx_list: Element<'_, Message> = if report.transactions.is_empty() {
            container(
                text("Belum ada transaksi offline pada tanggal WIB hari ini.")
                    .size(13)
                    .color(p.text_muted),
            )
            .padding(16)
            .width(Length::Fill)
            .style(elevated_card_style(state.theme))
            .into()
        } else {
            let rows = report.transactions.iter().fold(column![].spacing(6), |col, tx| {
                let status_color = match tx.status {
                    pos_core::outbox::OutboxStatus::Synced => p.success,
                    pos_core::outbox::OutboxStatus::Conflict
                    | pos_core::outbox::OutboxStatus::DeadLetter => p.danger,
                    _ => p.warning,
                };
                col.push(
                    container(
                        row![
                            column![
                                text(&tx.offline_receipt_code).size(13),
                                text(format!(
                                    "Kasir: {} | {} item | {}",
                                    tx.cashier, tx.items_count, tx.created_at
                                ))
                                .size(11)
                                .color(p.text_muted),
                            ]
                            .spacing(2)
                            .width(Length::Fill),
                            text(format_rupiah(tx.payable_amount)).size(14),
                            Space::with_width(12),
                            text(tx.status.as_str()).size(12).color(status_color),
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

        column![kpi_strip, tx_list]
            .spacing(12)
            .height(Length::Fill)
            .into()
    } else {
        container(text("Laporan tidak tersedia.").size(13).color(p.text_muted))
            .padding(16)
            .into()
    };

    container(
        column![header, body]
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

fn kpi_cell<'a>(label: &'a str, value: String, color: iced::Color) -> Element<'a, Message> {
    column![
        text(label).size(11),
        text(value).size(15).color(color),
    ]
    .spacing(3)
    .width(Length::FillPortion(1))
    .into()
}
