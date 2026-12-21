use crate::state::{AppState, Message};
use crate::theme::{
    elevated_card_style, input_style, primary_button_style, secondary_button_style,
    surface_card_style,
};
use iced::widget::{
    button, checkbox, column, container, row, scrollable, text, text_input, Space,
};
use iced::{Alignment, Element, Length};
use pos_core::config::{
    BarcodeCaptureMode, CustomerDisplayMode, LowSpecMode, PrinterTransport, ScaleProtocol,
};

pub fn view(state: &AppState) -> Element<'_, Message> {
    let p = state.theme.palette();
    let d = &state.settings_draft;

    let renderer_card = container(
        row![
            column![
                text("Profil Hardware & Renderer Pure-Native").size(14),
                text(format!(
                    "OS: {} ({}) | RAM: {} MB | CPU: {} core | Renderer aktif: {}",
                    state.system_profile.os,
                    state.system_profile.arch,
                    state.system_profile.total_ram_mb,
                    state.system_profile.cpu_cores,
                    state.renderer_decision.backend.display_label()
                ))
                .size(12)
                .color(p.accent_text),
                text(&state.renderer_decision.reason)
                    .size(11)
                    .color(p.text_muted),
            ]
            .spacing(3)
            .width(Length::Fill),
            button(text(format!("Tema: {}", state.theme.label())).size(12))
                .padding([8, 12])
                .style(secondary_button_style(state.theme, false))
                .on_press(Message::ToggleTheme),
        ]
        .spacing(12)
        .align_y(Alignment::Center),
    )
    .width(Length::Fill)
    .padding(12)
    .style(elevated_card_style(state.theme));

    let server_and_lowspec = container(
        column![
            text("Server & Mode Performa").size(14),
            row![
                text("Server URL").size(12).width(Length::Fixed(130.0)),
                text_input("https://pos.domain.com atau http://localhost:3000", &d.server_url)
                    .on_input(Message::SettingsServerUrlChanged)
                    .padding(7)
                    .size(13)
                    .style(input_style(state.theme))
                    .width(Length::Fill),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Low-Spec Mode").size(12).width(Length::Fixed(130.0)),
                mode_btn("Auto", d.low_spec_mode == LowSpecMode::Auto, Message::SettingsLowSpecModeSelected(LowSpecMode::Auto), state),
                mode_btn("On (tiny-skia)", d.low_spec_mode == LowSpecMode::On, Message::SettingsLowSpecModeSelected(LowSpecMode::On), state),
                mode_btn("Off (wgpu)", d.low_spec_mode == LowSpecMode::Off, Message::SettingsLowSpecModeSelected(LowSpecMode::Off), state),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            if state.restart_required_notice || d.low_spec_mode != state.boot_low_spec_mode {
                text("Restart diperlukan agar perubahan Low-Spec Mode / renderer aktif.")
                    .size(12)
                    .color(p.warning)
            } else {
                text("Perubahan Low-Spec Mode akan berlaku setelah aplikasi di-restart.")
                    .size(11)
                    .color(p.text_muted)
            },
        ]
        .spacing(8),
    )
    .width(Length::Fill)
    .padding(12)
    .style(elevated_card_style(state.theme));

    let printer_card = container(
        column![
            row![
                text("Printer ESC/POS Thermal").size(14),
                Space::with_width(Length::Fill),
                button(text("Test Print").size(12))
                    .padding([6, 12])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::TestPrintEscPos),
                button(text("Buka Laci").size(12))
                    .padding([6, 12])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::OpenCashDrawer),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Transport").size(12).width(Length::Fixed(130.0)),
                mode_btn("Spooler OS", d.printer_transport == PrinterTransport::Spooler, Message::SettingsPrinterTransportSelected(PrinterTransport::Spooler), state),
                mode_btn("LAN TCP:9100", d.printer_transport == PrinterTransport::Tcp, Message::SettingsPrinterTransportSelected(PrinterTransport::Tcp), state),
                mode_btn("Serial COM", d.printer_transport == PrinterTransport::Serial, Message::SettingsPrinterTransportSelected(PrinterTransport::Serial), state),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Nama Spooler").size(12).width(Length::Fixed(130.0)),
                text_input("Nama printer OS (kosong = default)", &d.printer_name)
                    .on_input(Message::SettingsPrinterNameChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::Fill),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("TCP Host / Port").size(12).width(Length::Fixed(130.0)),
                text_input("192.168.1.200", &d.printer_tcp_host)
                    .on_input(Message::SettingsPrinterTcpHostChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(3)),
                text_input("9100", &d.printer_tcp_port)
                    .on_input(Message::SettingsPrinterTcpPortChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(1)),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Serial Port / Baud").size(12).width(Length::Fixed(130.0)),
                text_input("COM3", &d.printer_serial_port)
                    .on_input(Message::SettingsPrinterSerialPortChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
                text_input("9600", &d.printer_baud_rate)
                    .on_input(Message::SettingsPrinterBaudChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(1)),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
        ]
        .spacing(8),
    )
    .width(Length::Fill)
    .padding(12)
    .style(elevated_card_style(state.theme));

    let scale_card = container(
        column![
            row![
                text("Timbangan Digital RS-232").size(14),
                Space::with_width(Length::Fill),
                checkbox("Aktifkan Timbangan", d.scale_enabled)
                    .on_toggle(Message::SettingsScaleEnabledToggled)
                    .size(16),
                button(text("Test Baca").size(12))
                    .padding([6, 12])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::ReadScaleWeight),
                button(text("Tare").size(12))
                    .padding([6, 12])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::TestScaleTare),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Port / Baud").size(12).width(Length::Fixed(130.0)),
                text_input("COM4", &d.scale_port)
                    .on_input(Message::SettingsScalePortChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
                text_input("9600", &d.scale_baud_rate)
                    .on_input(Message::SettingsScaleBaudChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(1)),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Protokol").size(12).width(Length::Fixed(130.0)),
                mode_btn("Auto", d.scale_protocol == ScaleProtocol::Auto, Message::SettingsScaleProtocolSelected(ScaleProtocol::Auto), state),
                mode_btn("CAS", d.scale_protocol == ScaleProtocol::Cas, Message::SettingsScaleProtocolSelected(ScaleProtocol::Cas), state),
                mode_btn("Toledo", d.scale_protocol == ScaleProtocol::Toledo, Message::SettingsScaleProtocolSelected(ScaleProtocol::Toledo), state),
                mode_btn("Generic", d.scale_protocol == ScaleProtocol::Generic, Message::SettingsScaleProtocolSelected(ScaleProtocol::Generic), state),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
        ]
        .spacing(8),
    )
    .width(Length::Fill)
    .padding(12)
    .style(elevated_card_style(state.theme));

    let pole_and_scanner_card = container(
        column![
            row![
                text("Customer Pole Display (2x20 VFD) & Barcode HID").size(14),
                Space::with_width(Length::Fill),
                button(text("Test Pole").size(12))
                    .padding([6, 12])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::TestPoleDisplay),
                button(text("Clear Pole").size(12))
                    .padding([6, 12])
                    .style(secondary_button_style(state.theme, false))
                    .on_press(Message::ClearPoleDisplay),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Mode Display").size(12).width(Length::Fixed(130.0)),
                mode_btn("Off", d.customer_display_mode == CustomerDisplayMode::Off, Message::SettingsPoleModeSelected(CustomerDisplayMode::Off), state),
                mode_btn("Serial VFD", d.customer_display_mode == CustomerDisplayMode::SerialVfd, Message::SettingsPoleModeSelected(CustomerDisplayMode::SerialVfd), state),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Pole Port / Baud").size(12).width(Length::Fixed(130.0)),
                text_input("COM5", &d.customer_display_port)
                    .on_input(Message::SettingsPolePortChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
                text_input("9600", &d.customer_display_baud_rate)
                    .on_input(Message::SettingsPoleBaudChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(1)),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Mode Barcode").size(12).width(Length::Fixed(130.0)),
                mode_btn("HID Wedge (<35ms)", d.barcode_hid_mode == BarcodeCaptureMode::Wedge, Message::SettingsBarcodeModeSelected(BarcodeCaptureMode::Wedge), state),
                mode_btn("Serial COM", d.barcode_hid_mode == BarcodeCaptureMode::Serial, Message::SettingsBarcodeModeSelected(BarcodeCaptureMode::Serial), state),
                mode_btn("Raw HID", d.barcode_hid_mode == BarcodeCaptureMode::RawHid, Message::SettingsBarcodeModeSelected(BarcodeCaptureMode::RawHid), state),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
            row![
                text("Barcode Port / VID:PID").size(12).width(Length::Fixed(130.0)),
                text_input("COM6", &d.barcode_serial_port)
                    .on_input(Message::SettingsBarcodePortChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
                text_input("9600", &d.barcode_baud_rate)
                    .on_input(Message::SettingsBarcodeBaudChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(1)),
                text_input("05e0:1200", &d.barcode_hid_vid_pid)
                    .on_input(Message::SettingsBarcodeVidPidChanged)
                    .padding(7)
                    .size(12)
                    .style(input_style(state.theme))
                    .width(Length::FillPortion(2)),
            ]
            .spacing(8)
            .align_y(Alignment::Center),
        ]
        .spacing(8),
    )
    .width(Length::Fill)
    .padding(12)
    .style(elevated_card_style(state.theme));

    let mut inventory_lines = Vec::new();
    if let Some(inv) = &state.printers_inventory {
        inventory_lines.push(format!(
            "Spooler OS: {} | Port Serial: {}",
            inv.spooler_printers
                .iter()
                .map(|s| s.name.as_str())
                .collect::<Vec<_>>()
                .join(", "),
            inv.serial_ports
                .iter()
                .map(|s| format!("{} ({})", s.port_name, s.description))
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if !state.barcode_devices.is_empty() {
        inventory_lines.push(format!(
            "Scanner terdeteksi: {}",
            state
                .barcode_devices
                .iter()
                .take(8)
                .map(|d| d.name.as_str())
                .collect::<Vec<_>>()
                .join(", ")
        ));
    }
    if let Some(diag) = &state.log_diagnostics {
        inventory_lines.push(format!(
            "Log aktif: {} ({} byte) | Crash dumps: {}",
            diag.active_log_path,
            diag.active_log_bytes,
            diag.crash_files.len()
        ));
    }

    let action_bar = row![
        button(text("Simpan Pengaturan").size(14))
            .padding([10, 18])
            .style(primary_button_style(state.theme))
            .on_press(Message::SaveHardwareSettings),
        button(text("Deteksi Port & Scanner").size(13))
            .padding([10, 14])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::RefreshHardwareInventory),
        button(text("Muat Log Diagnostik").size(13))
            .padding([10, 14])
            .style(secondary_button_style(state.theme, false))
            .on_press(Message::RefreshLogDiagnostics),
    ]
    .spacing(10);

    let mut body = column![
        renderer_card,
        server_and_lowspec,
        printer_card,
        scale_card,
        pole_and_scanner_card,
        action_bar,
    ]
    .spacing(10);

    if !inventory_lines.is_empty() {
        let info_col = inventory_lines
            .into_iter()
            .fold(column![].spacing(4), |c, line| {
                c.push(text(line).size(11).color(p.text_muted))
            });
        body = body.push(
            container(info_col)
                .width(Length::Fill)
                .padding(10)
                .style(elevated_card_style(state.theme)),
        );
    }

    container(scrollable(body).height(Length::Fill))
        .width(Length::Fill)
        .height(Length::Fill)
        .padding(14)
        .style(surface_card_style(state.theme))
        .into()
}

fn mode_btn<'a>(
    label: &'a str,
    active: bool,
    msg: Message,
    state: &AppState,
) -> Element<'a, Message> {
    button(text(label).size(12))
        .padding([6, 10])
        .style(secondary_button_style(state.theme, active))
        .on_press(msg)
        .into()
}
