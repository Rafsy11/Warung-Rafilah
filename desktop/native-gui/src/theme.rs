use iced::widget::{button, container, text_input};
use iced::{Border, Color, Theme};
use pos_core::currency::format_rp;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum ThemeMode {
    #[default]
    ObsidianDark,
    NeutralSlateLight,
}

impl ThemeMode {
    pub fn toggle(self) -> Self {
        match self {
            ThemeMode::ObsidianDark => ThemeMode::NeutralSlateLight,
            ThemeMode::NeutralSlateLight => ThemeMode::ObsidianDark,
        }
    }

    pub fn label(self) -> &'static str {
        match self {
            ThemeMode::ObsidianDark => "Obsidian Dark",
            ThemeMode::NeutralSlateLight => "Neutral Slate Light",
        }
    }

    pub fn palette(self) -> Palette {
        match self {
            ThemeMode::ObsidianDark => Palette::OBSIDIAN_DARK,
            ThemeMode::NeutralSlateLight => Palette::NEUTRAL_SLATE_LIGHT,
        }
    }

    pub fn to_iced_theme(self) -> Theme {
        let p = self.palette();
        Theme::custom(
            self.label().to_string(),
            iced::theme::Palette {
                background: p.canvas,
                text: p.text,
                primary: p.primary,
                success: p.success,
                danger: p.danger,
            },
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Palette {
    pub canvas: Color,
    pub surface: Color,
    pub surface_low: Color,
    pub elevated: Color,
    pub primary: Color,
    pub primary_hover: Color,
    pub on_primary: Color,
    pub accent_text: Color,
    pub focus_ring: Color,
    pub text: Color,
    pub text_muted: Color,
    pub border: Color,
    pub success: Color,
    pub warning: Color,
    pub danger: Color,
}

const fn rgb_hex(hex: u32) -> Color {
    Color::from_rgb(
        ((hex >> 16) & 0xFF) as f32 / 255.0,
        ((hex >> 8) & 0xFF) as f32 / 255.0,
        (hex & 0xFF) as f32 / 255.0,
    )
}

impl Palette {
    /// Obsidian Black dark-first palette (DESIGN.md v1.2 — Enterprise Craft):
    /// `#070709` canvas, `#101114` surface, `#15171C` surface_low, `#1D2027` elevated,
    /// `#008080` Core Teal primary CTA, `#2DD4BF` accent text, `#14B8A6` focus ring.
    pub const OBSIDIAN_DARK: Self = Self {
        canvas: rgb_hex(0x070709),
        surface: rgb_hex(0x101114),
        surface_low: rgb_hex(0x15171C),
        elevated: rgb_hex(0x1D2027),
        primary: rgb_hex(0x008080),
        primary_hover: rgb_hex(0x044A4D),
        on_primary: rgb_hex(0xFFFFFF),
        accent_text: rgb_hex(0x2DD4BF),
        focus_ring: rgb_hex(0x14B8A6),
        text: rgb_hex(0xF8FAFC),
        text_muted: rgb_hex(0x94A3B8),
        border: rgb_hex(0x262932),
        success: rgb_hex(0x34D399),
        warning: rgb_hex(0xFBBF24),
        danger: rgb_hex(0xF87171),
    };

    /// Neutral Slate Light palette (DESIGN.md v1.2 — Enterprise Craft):
    /// `#F8FAFC` canvas, `#FFFFFF` surface, `#F1F5F9` surface_low, `#E2E8F0` elevated/outline,
    /// `#008080` Core Teal primary CTA, `#006B6B` accent text, `#0F172A` text.
    pub const NEUTRAL_SLATE_LIGHT: Self = Self {
        canvas: rgb_hex(0xF8FAFC),
        surface: rgb_hex(0xFFFFFF),
        surface_low: rgb_hex(0xF1F5F9),
        elevated: rgb_hex(0xE2E8F0),
        primary: rgb_hex(0x008080),
        primary_hover: rgb_hex(0x044A4D),
        on_primary: rgb_hex(0xFFFFFF),
        accent_text: rgb_hex(0x006B6B),
        focus_ring: rgb_hex(0x008080),
        text: rgb_hex(0x0F172A),
        text_muted: rgb_hex(0x475569),
        border: rgb_hex(0xE2E8F0),
        success: rgb_hex(0x047857),
        warning: rgb_hex(0xB45309),
        danger: rgb_hex(0xDC2626),
    };
}

pub fn format_rupiah(amount: f64) -> String {
    format_rp(amount)
}

pub fn canvas_style(mode: ThemeMode) -> impl Fn(&Theme) -> container::Style {
    move |_| {
        let p = mode.palette();
        container::Style {
            background: Some(p.canvas.into()),
            text_color: Some(p.text),
            ..Default::default()
        }
    }
}

pub fn surface_card_style(mode: ThemeMode) -> impl Fn(&Theme) -> container::Style {
    move |_| {
        let p = mode.palette();
        container::Style {
            background: Some(p.surface.into()),
            text_color: Some(p.text),
            border: Border {
                color: p.border,
                width: 1.0,
                radius: 8.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn elevated_card_style(mode: ThemeMode) -> impl Fn(&Theme) -> container::Style {
    move |_| {
        let p = mode.palette();
        container::Style {
            background: Some(p.surface_low.into()),
            text_color: Some(p.text),
            border: Border {
                color: p.border,
                width: 1.0,
                radius: 8.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn status_banner_style(
    mode: ThemeMode,
    is_error: bool,
) -> impl Fn(&Theme) -> container::Style {
    move |_| {
        let p = mode.palette();
        let border_color = if is_error { p.danger } else { p.focus_ring };
        container::Style {
            background: Some(p.elevated.into()),
            text_color: Some(if is_error { p.danger } else { p.text }),
            border: Border {
                color: border_color,
                width: 1.0,
                radius: 6.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn warning_banner_style(mode: ThemeMode) -> impl Fn(&Theme) -> container::Style {
    move |_| {
        let p = mode.palette();
        container::Style {
            background: Some(p.surface_low.into()),
            text_color: Some(p.warning),
            border: Border {
                color: p.warning,
                width: 1.0,
                radius: 6.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn primary_button_style(mode: ThemeMode) -> impl Fn(&Theme, button::Status) -> button::Style {
    move |_, status| {
        let p = mode.palette();
        let bg = match status {
            button::Status::Hovered | button::Status::Pressed => p.primary_hover,
            button::Status::Disabled => p.elevated,
            button::Status::Active => p.primary,
        };
        let fg = match status {
            button::Status::Disabled => p.text_muted,
            _ => p.on_primary,
        };
        button::Style {
            background: Some(bg.into()),
            text_color: fg,
            border: Border {
                color: if matches!(status, button::Status::Disabled) {
                    p.border
                } else {
                    p.primary
                },
                width: 1.0,
                radius: 6.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn secondary_button_style(
    mode: ThemeMode,
    active: bool,
) -> impl Fn(&Theme, button::Status) -> button::Style {
    move |_, status| {
        let p = mode.palette();
        let bg = match status {
            button::Status::Hovered | button::Status::Pressed => p.elevated,
            button::Status::Disabled => p.canvas,
            button::Status::Active => {
                if active {
                    p.elevated
                } else {
                    p.surface
                }
            }
        };
        let border_color = if active { p.focus_ring } else { p.border };
        let text_color = match status {
            button::Status::Disabled => p.text_muted,
            _ => p.text,
        };
        button::Style {
            background: Some(bg.into()),
            text_color,
            border: Border {
                color: border_color,
                width: if active { 1.5 } else { 1.0 },
                radius: 6.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn danger_button_style(mode: ThemeMode) -> impl Fn(&Theme, button::Status) -> button::Style {
    move |_, status| {
        let p = mode.palette();
        let bg = match status {
            button::Status::Hovered | button::Status::Pressed => p.elevated,
            _ => p.surface,
        };
        button::Style {
            background: Some(bg.into()),
            text_color: p.danger,
            border: Border {
                color: p.danger,
                width: 1.0,
                radius: 6.0.into(),
            },
            ..Default::default()
        }
    }
}

pub fn input_style(mode: ThemeMode) -> impl Fn(&Theme, text_input::Status) -> text_input::Style {
    move |_, status| {
        let p = mode.palette();
        let border_color = match status {
            text_input::Status::Focused => p.focus_ring,
            text_input::Status::Hovered => p.text_muted,
            _ => p.border,
        };
        text_input::Style {
            background: p.surface_low.into(),
            border: Border {
                color: border_color,
                width: if matches!(status, text_input::Status::Focused) {
                    2.0
                } else {
                    1.0
                },
                radius: 6.0.into(),
            },
            icon: p.text_muted,
            placeholder: p.text_muted,
            value: p.text,
            selection: p.primary,
        }
    }
}

#[cfg(test)]
fn srgb_channel_luminance(c: f32) -> f64 {
    let v = c as f64;
    if v <= 0.03928 {
        v / 12.92
    } else {
        ((v + 0.055) / 1.055).powf(2.4)
    }
}

#[cfg(test)]
pub fn relative_luminance(color: Color) -> f64 {
    0.2126 * srgb_channel_luminance(color.r)
        + 0.7152 * srgb_channel_luminance(color.g)
        + 0.0722 * srgb_channel_luminance(color.b)
}

#[cfg(test)]
pub fn contrast_ratio(a: Color, b: Color) -> f64 {
    let l1 = relative_luminance(a);
    let l2 = relative_luminance(b);
    let (hi, lo) = if l1 >= l2 { (l1, l2) } else { (l2, l1) };
    (hi + 0.05) / (lo + 0.05)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn switches_between_obsidian_dark_and_neutral_slate_light() {
        let dark = ThemeMode::ObsidianDark;
        assert_eq!(dark.palette(), Palette::OBSIDIAN_DARK);
        assert_eq!(dark.palette().canvas, rgb_hex(0x070709));
        assert_eq!(dark.palette().surface, rgb_hex(0x101114));
        assert_eq!(dark.palette().surface_low, rgb_hex(0x15171C));
        assert_eq!(dark.palette().elevated, rgb_hex(0x1D2027));
        assert_eq!(dark.palette().primary, rgb_hex(0x008080));
        assert_eq!(dark.palette().accent_text, rgb_hex(0x2DD4BF));
        assert_eq!(dark.palette().focus_ring, rgb_hex(0x14B8A6));
        assert_eq!(dark.palette().text, rgb_hex(0xF8FAFC));

        let light = dark.toggle();
        assert_eq!(light, ThemeMode::NeutralSlateLight);
        assert_eq!(light.palette().canvas, rgb_hex(0xF8FAFC));
        assert_eq!(light.palette().surface, rgb_hex(0xFFFFFF));
        assert_eq!(light.palette().primary, rgb_hex(0x008080));
        assert_eq!(light.palette().accent_text, rgb_hex(0x006B6B));
        assert_eq!(light.palette().text, rgb_hex(0x0F172A));
        assert_eq!(light.toggle(), ThemeMode::ObsidianDark);
    }

    #[test]
    fn satisfies_wcag_aa_contrast_across_palettes() {
        for mode in [ThemeMode::ObsidianDark, ThemeMode::NeutralSlateLight] {
            let p = mode.palette();
            assert!(
                contrast_ratio(p.text, p.canvas) >= 4.5,
                "{mode:?} text vs canvas contrast failed AA"
            );
            assert!(
                contrast_ratio(p.text, p.surface) >= 4.5,
                "{mode:?} text vs surface contrast failed AA"
            );
            assert!(
                contrast_ratio(p.text, p.surface_low) >= 4.5,
                "{mode:?} text vs surface_low contrast failed AA"
            );
            assert!(
                contrast_ratio(p.text, p.elevated) >= 4.5,
                "{mode:?} text vs elevated contrast failed AA"
            );
            assert!(
                contrast_ratio(p.accent_text, p.canvas) >= 4.5,
                "{mode:?} accent_text vs canvas contrast failed AA"
            );
            assert!(
                contrast_ratio(p.accent_text, p.surface) >= 4.5,
                "{mode:?} accent_text vs surface contrast failed AA"
            );
            assert!(
                contrast_ratio(p.accent_text, p.surface_low) >= 4.5,
                "{mode:?} accent_text vs surface_low contrast failed AA"
            );
            assert!(
                contrast_ratio(p.on_primary, p.primary) >= 4.5,
                "{mode:?} on_primary vs primary contrast failed AA"
            );
            assert!(
                contrast_ratio(p.on_primary, p.primary_hover) >= 4.5,
                "{mode:?} on_primary vs primary_hover contrast failed AA"
            );
        }
    }

    #[test]
    fn formats_rupiah_via_pos_core() {
        assert_eq!(format_rupiah(15_000.0), "Rp 15.000");
        assert_eq!(format_rupiah(0.0), "Rp 0");
    }
}
