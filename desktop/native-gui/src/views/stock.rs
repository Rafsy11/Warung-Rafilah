use crate::state::{AppState, LOW_STOCK_THRESHOLD, Message, VIRTUAL_SLICE_SIZE};
use crate::theme::{
    elevated_card_style, format_rupiah, input_style, secondary_button_style, surface_card_style,
};
use iced::widget::{button, checkbox, column, container, row, scrollable, text, text_input, Space};
use iced::{Alignment, Element, Length};

pub fn view(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();
    let total_pages = state.total_stock_pages();
    let visible = state.visible_stock_slice();

    let controls = row![
        text("Monitor Stok Lokal (Read-Only)").size(16),
        Space::with_width(16),
        text_input("Cari produk / barcode...", &state.stock_query)
            .on_input(Message::StockQueryChanged)
            .padding([8, 12])
            .size(13)
            .style(input_style(state.theme))
            .width(Length::Fixed(280.0)),
        checkbox(
            format!("Stok menipis (<= {LOW_STOCK_THRESHOLD})"),
            state.stock_low_only
        )
        .on_toggle(Message::ToggleLowStockOnly)
        .size(16),
        Space::with_width(Length::Fill),
        button(text("<").size(12))
            .padding([6, 10])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::StockPrevPage),
        text(format!(
            "Hal {} / {total_pages} ({} item, slice {VIRTUAL_SLICE_SIZE})",
            state.stock_page + 1,
            state.stock_products.len()
        ))
        .size(12)
        .color(p.text_muted),
        button(text(">").size(12))
            .padding([6, 10])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::StockNextPage),
    ]
    .spacing(10)
    .align_y(Alignment::Center);

    let list: Element<'_, Message> = if visible.is_empty() {
        container(
            text("Tidak ada produk stok lokal yang cocok dengan filter.")
                .size(13)
                .color(p.text_muted),
        )
        .padding(16)
        .style(elevated_card_style(state.theme))
        .into()
    } else {
        let rows = visible.iter().fold(column![].spacing(6), |col, item| {
            let price = item.sell_price.trim().parse::<f64>().unwrap_or(0.0);
            let stock_color = if item.effective_stock <= 0 {
                p.danger
            } else if item.effective_stock <= LOW_STOCK_THRESHOLD {
                p.warning
            } else {
                p.success
            };

            let card = container(
                row![
                    column![
                        text(&item.name).size(14),
                        text(format!(
                            "Barcode: {} | Kategori: {}",
                            if item.barcode.is_empty() { "-" } else { &item.barcode },
                            if item.category.is_empty() { "Umum" } else { &item.category }
                        ))
                        .size(11)
                        .color(p.text_muted),
                    ]
                    .spacing(2)
                    .width(Length::Fill),
                    text(format_rupiah(price)).size(13),
                    Space::with_width(16),
                    text(format!("{} {}", item.effective_stock, item.unit))
                        .size(14)
                        .color(stock_color),
                ]
                .spacing(8)
                .align_y(Alignment::Center),
            )
            .padding(10)
            .style(elevated_card_style(state.theme));

            col.push(card)
        });
        scrollable(rows).height(Length::Fill).into()
    };

    container(
        column![controls, list]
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
