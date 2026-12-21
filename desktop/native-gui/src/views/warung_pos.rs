use crate::state::{
    manual_name_input_id, payment_input_id, search_input_id, AppState, Message, VIRTUAL_SLICE_SIZE,
};
use crate::theme::{
    danger_button_style, elevated_card_style, format_rupiah, input_style, primary_button_style,
    secondary_button_style, surface_card_style,
};
use iced::widget::{
    button, checkbox, column, container, row, scrollable, text, text_input, Space,
};
use iced::{Alignment, Element, Length};
use pos_core::offline_catalog::MAX_OFFLINE_MANUAL_DISCOUNT_PCT;

pub fn view(state: &AppState) -> Element<'_, Message> {
    let left_pane = catalog_pane(state);
    let right_pane = cart_and_payment_pane(state);

    // 55/45 split keeps catalog, cart items, total, and pay button usable at 960x640
    row![
        container(left_pane)
            .width(Length::FillPortion(55))
            .height(Length::Fill),
        container(right_pane)
            .width(Length::FillPortion(45))
            .height(Length::Fill),
    ]
    .spacing(8)
    .width(Length::Fill)
    .height(Length::Fill)
    .into()
}

fn catalog_pane(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();

    let search_bar = row![
        text_input("Cari produk / scan barcode [F7]", &state.search_query)
            .id(search_input_id())
            .on_input(Message::SearchQueryChanged)
            .on_submit(Message::SubmitSearchOrBarcode)
            .padding([7, 10])
            .size(13)
            .style(input_style(state.theme))
            .width(Length::Fill),
        button(text("+ Manual [Alt+N]").size(12))
            .padding([7, 9])
            .style(secondary_button_style(state.theme, state.show_manual_entry))
            .on_press(Message::ToggleManualPanel),
        button(text("Laci [*]").size(12))
            .padding([7, 9])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::OpenCashDrawer),
    ]
    .spacing(6)
    .align_y(Alignment::Center);

    let mut col = column![search_bar].spacing(8);

    if state.show_manual_entry {
        let manual_box = container(
            column![
                text("Tambah item manual (non-katalog)").size(12).color(p.text),
                row![
                    text_input("Nama barang/jasa", &state.manual_name)
                        .id(manual_name_input_id())
                        .on_input(Message::ManualNameChanged)
                        .on_submit(Message::AddManualItem)
                        .padding(6)
                        .size(12)
                        .style(input_style(state.theme))
                        .width(Length::FillPortion(4)),
                    text_input("Harga (Rp)", &state.manual_price)
                        .on_input(Message::ManualPriceChanged)
                        .on_submit(Message::AddManualItem)
                        .padding(6)
                        .size(12)
                        .style(input_style(state.theme))
                        .width(Length::FillPortion(2)),
                    text_input("Qty", &state.manual_qty)
                        .on_input(Message::ManualQtyChanged)
                        .on_submit(Message::AddManualItem)
                        .padding(6)
                        .size(12)
                        .style(input_style(state.theme))
                        .width(Length::FillPortion(1)),
                    button(text("Tambah").size(12))
                        .padding([6, 10])
                        .style(primary_button_style(state.theme))
                        .on_press(Message::AddManualItem),
                ]
                .spacing(6)
                .align_y(Alignment::Center),
            ]
            .spacing(6),
        )
        .padding(8)
        .style(elevated_card_style(state.theme));
        col = col.push(manual_box);
    }

    // RS-232 Scale Quick Bar (visible when scale is enabled in settings)
    if state.config.scale_enabled {
        let weight_text = state
            .last_scale_reading
            .as_ref()
            .map(|r| {
                format!(
                    "{:.3} kg ({})",
                    r.weight_kg,
                    if r.stable { "stabil" } else { "gerak" }
                )
            })
            .unwrap_or_else(|| "Belum dibaca".to_string());

        let scale_bar = container(
            row![
                text(format!("Timbangan ({}): {weight_text}", state.config.scale_port)).size(11),
                button(text(if state.scale_busy { "Baca..." } else { "Baca" }).size(11))
                    .padding([5, 8])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::ReadScaleWeight),
                text_input("Label", &state.scale_item_label)
                    .on_input(Message::ScaleItemLabelChanged)
                    .padding(5)
                    .size(11)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
                text_input("Rp/kg", &state.scale_price_per_kg)
                    .on_input(Message::ScalePricePerKgChanged)
                    .padding(5)
                    .size(11)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
                button(text("+ Keranjang").size(11))
                    .padding([5, 8])
                    .style(primary_button_style(state.theme))
                    .on_press(Message::AddWeighedItemToCart),
            ]
            .spacing(6)
            .align_y(Alignment::Center),
        )
        .padding(6)
        .style(elevated_card_style(state.theme));
        col = col.push(scale_bar);
    }

    // Virtual slice product grid (bounded O(viewport) items for low-spec PCs)
    let visible = state.visible_product_slice();
    let total_pages = state.total_grid_pages();

    let grid_header = row![
        text(format!(
            "Katalog lokal ({} item, maks {VIRTUAL_SLICE_SIZE}/hal)",
            state.products.len()
        ))
        .size(11)
        .color(p.text_muted),
        Space::with_width(Length::Fill),
        button(text("Ulang Struk [F10]").size(11))
            .padding([3, 8])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::ReprintLastReceipt),
        button(text("<").size(11))
            .padding([3, 8])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::GridPrevPage),
        text(format!("Hal {}/{total_pages}", state.grid_page + 1))
            .size(11)
            .color(p.text_muted),
        button(text(">").size(11))
            .padding([3, 8])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::GridNextPage),
    ]
    .spacing(6)
    .align_y(Alignment::Center);
    col = col.push(grid_header);

    let list_body: Element<'_, Message> = if visible.is_empty() {
        container(
            text("Belum ada produk di katalog lokal. Sinkronkan di tab Sinkron [F8] atau gunakan + Manual [Alt+N].")
                .size(12)
                .color(p.text_muted),
        )
        .padding(14)
        .width(Length::Fill)
        .style(elevated_card_style(state.theme))
        .into()
    } else {
        // 2-column grid ensures product cards remain readable at 960x640
        let mut grid_rows = column![].spacing(6);
        for pair in visible.chunks(2) {
            let mut r = row![].spacing(6);
            for prod in pair {
                let price = prod.sell_price.trim().parse::<f64>().unwrap_or(0.0);
                let out_of_stock = prod.effective_stock <= 0;
                let stock_color = if out_of_stock {
                    p.danger
                } else if prod.effective_stock <= 5 {
                    p.warning
                } else {
                    p.text_muted
                };

                let card_btn = button(
                    column![
                        text(&prod.name).size(12).color(p.text),
                        text(if prod.barcode.trim().is_empty() {
                            prod.category.as_str()
                        } else {
                            prod.barcode.as_str()
                        })
                        .size(11)
                        .color(p.text_muted),
                        row![
                            text(format_rupiah(price)).size(13).color(p.text),
                            Space::with_width(Length::Fill),
                            text(format!("Stok: {}", prod.effective_stock))
                                .size(11)
                                .color(stock_color),
                        ]
                        .align_y(Alignment::Center),
                    ]
                    .spacing(2),
                )
                .width(Length::FillPortion(1))
                .padding(8)
                .style(secondary_button_style(state.theme, false));

                let card_elem = if out_of_stock {
                    card_btn
                } else {
                    card_btn.on_press(Message::AddProductToCart(prod.id.clone()))
                };
                r = r.push(card_elem);
            }
            for _ in pair.len()..2 {
                r = r.push(Space::with_width(Length::FillPortion(1)));
            }
            grid_rows = grid_rows.push(r);
        }
        scrollable(grid_rows).height(Length::Fill).into()
    };

    col = col.push(list_body);

    container(col)
        .width(Length::Fill)
        .height(Length::Fill)
        .padding(8)
        .style(surface_card_style(state.theme))
        .into()
}

fn cart_and_payment_pane(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();

    let cart_header = row![
        text(format!("Keranjang ({} item)", state.cart.len())).size(14),
        Space::with_width(Length::Fill),
        button(text("Kosongkan [F4]").size(11))
            .padding([4, 8])
            .style(danger_button_style(state.theme))
            .on_press(Message::ClearCart),
    ]
    .align_y(Alignment::Center);

    let cart_list: Element<'_, Message> = if state.cart.is_empty() {
        container(
            text("Keranjang kosong. Scan barcode atau pilih produk.")
                .size(12)
                .color(p.text_muted),
        )
        .padding(10)
        .width(Length::Fill)
        .style(elevated_card_style(state.theme))
        .into()
    } else {
        let items_col = state
            .cart
            .iter()
            .enumerate()
            .fold(column![].spacing(5), |col, (idx, line)| {
                let tier_info = line
                    .active_tier_name
                    .as_deref()
                    .map(|t| format!(" ({t})"))
                    .unwrap_or_default();

                let item_row = container(
                    row![
                        column![
                            text(&line.name).size(12),
                            text(format!(
                                "{} x {}{tier_info}",
                                line.quantity,
                                format_rupiah(line.unit_price)
                            ))
                            .size(11)
                            .color(p.text_muted),
                        ]
                        .spacing(1)
                        .width(Length::Fill),
                        row![
                            button(text("-").size(12))
                                .padding([3, 7])
                                .style(secondary_button_style(state.theme, false))
                                .on_press(Message::DecrementCartItem(idx)),
                            text(format!("{}", line.quantity as i64)).size(12),
                            button(text("+").size(12))
                                .padding([3, 7])
                                .style(secondary_button_style(state.theme, false))
                                .on_press(Message::IncrementCartItem(idx)),
                            text(format_rupiah(line.subtotal())).size(12),
                            button(text("x").size(11))
                                .padding([3, 6])
                                .style(danger_button_style(state.theme))
                                .on_press(Message::RemoveCartItem(idx)),
                        ]
                        .spacing(4)
                        .align_y(Alignment::Center),
                    ]
                    .spacing(6)
                    .align_y(Alignment::Center),
                )
                .padding(6)
                .style(elevated_card_style(state.theme));

                col.push(item_row)
            });

        items_col.into()
    };

    // Loyalty Attach-to-Earn Picker placed inside the scrollable upper cart region
    // so total & Pay CTA remain pinned and visible even at 960x640 height.
    let loyalty_box = loyalty_picker(state);
    let upper_scroll = scrollable(column![cart_list, loyalty_box].spacing(6))
        .height(Length::Fill);

    // Totals & CASH checkout footer (compact so it never overflows 640px height)
    let subtotal = state.cart_subtotal();
    let max_disc = state.max_offline_discount();
    let payable = state.cart_payable();
    let received = state.parsed_payment_received();
    let change = if received >= payable {
        received - payable
    } else {
        0.0
    };

    let payment_box = container(
        column![
            row![
                text("Metode offline").size(11).color(p.text_muted),
                Space::with_width(Length::Fill),
                text("Tunai (CASH)").size(11).color(p.accent_text),
            ],
            row![
                text("Subtotal").size(12).color(p.text_muted),
                Space::with_width(Length::Fill),
                text(format_rupiah(subtotal)).size(12),
            ],
            row![
                text(format!("Diskon (maks {MAX_OFFLINE_MANUAL_DISCOUNT_PCT}%)"))
                    .size(11)
                    .color(p.text_muted),
                Space::with_width(Length::Fill),
                text_input("0", &state.discount_input)
                    .on_input(Message::DiscountInputChanged)
                    .on_submit(Message::FocusPaymentInput)
                    .padding([4, 7])
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::Fixed(110.0)),
            ]
            .align_y(Alignment::Center),
            row![
                text(format!("Batas: {}", format_rupiah(max_disc)))
                    .size(11)
                    .color(p.text_muted),
                Space::with_width(Length::Fill),
                text(format_rupiah(payable)).size(16).color(p.text),
            ]
            .align_y(Alignment::Center),
            row![
                text("Tunai [F9]").size(12),
                Space::with_width(Length::Fill),
                text_input("Kosong = pas", &state.payment_received_input)
                    .id(payment_input_id())
                    .on_input(Message::PaymentReceivedChanged)
                    .on_submit(Message::SubmitCashCheckout)
                    .padding([5, 8])
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::Fixed(130.0)),
            ]
            .align_y(Alignment::Center),
            row![
                button(text("Pas").size(11))
                    .padding([4, 7])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::SetExactCash),
                button(text("+10rb").size(11))
                    .padding([4, 7])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::AddCashPreset(10_000.0)),
                button(text("+50rb").size(11))
                    .padding([4, 7])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::AddCashPreset(50_000.0)),
                button(text("+100rb").size(11))
                    .padding([4, 7])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::AddCashPreset(100_000.0)),
                Space::with_width(Length::Fill),
                text(format!("Kembali: {}", format_rupiah(change)))
                    .size(11)
                    .color(p.text_muted),
            ]
            .spacing(4)
            .align_y(Alignment::Center),
            checkbox("Cetak struk otomatis", state.auto_print_receipt)
                .on_toggle(Message::ToggleAutoPrint)
                .text_size(12)
                .size(14),
            button(text("Bayar tunai & simpan offline [Enter]").size(13))
                .width(Length::Fill)
                .padding([9, 12])
                .style(primary_button_style(state.theme))
                .on_press(Message::SubmitCashCheckout),
        ]
        .spacing(5),
    )
    .padding(8)
    .style(elevated_card_style(state.theme));

    container(
        column![cart_header, upper_scroll, payment_box]
            .spacing(6)
            .height(Length::Fill),
    )
    .width(Length::Fill)
    .height(Length::Fill)
    .padding(8)
    .style(surface_card_style(state.theme))
    .into()
}

fn loyalty_picker(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();
    let program_label = state
        .loyalty_program
        .as_ref()
        .filter(|lp| lp.enabled)
        .map(|lp| format!("{} (Attach-to-Earn)", lp.program_name))
        .unwrap_or_else(|| "Member loyalty (Attach-to-Earn)".to_string());

    let mut col = column![text(program_label).size(11).color(p.text_muted)].spacing(4);

    if let Some(cust) = &state.selected_customer {
        col = col.push(
            row![
                text(format!(
                    "{} ({}) — {} stempel",
                    cust.name, cust.phone, cust.stamp_balance
                ))
                .size(11)
                .color(p.accent_text),
                Space::with_width(Length::Fill),
                button(text("Lepas").size(11))
                    .padding([3, 7])
                    .style(danger_button_style(state.theme))
                    .on_press(Message::ClearSelectedCustomer),
            ]
            .align_y(Alignment::Center),
        );
    } else {
        col = col.push(
            text_input("Cari member nama / no. HP...", &state.customer_query)
                .on_input(Message::CustomerQueryChanged)
                .padding(5)
                .size(11)
                .style(input_style(state.theme)),
        );
        if !state.customers.is_empty() {
            let picks = state.customers.iter().take(3).fold(row![].spacing(4), |r, c| {
                r.push(
                    button(text(format!("{} ({}st)", c.name, c.stamp_balance)).size(11))
                        .padding([3, 6])
                        .style(secondary_button_style(state.theme, false))
                        .on_press(Message::SelectCustomer(c.id.clone())),
                )
            });
            col = col.push(picks);
        }
    }

    container(col)
        .width(Length::Fill)
        .padding(6)
        .style(elevated_card_style(state.theme))
        .into()
}
