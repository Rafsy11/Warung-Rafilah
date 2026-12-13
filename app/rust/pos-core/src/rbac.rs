//! Port of `lib/rbac.ts`.

use crate::types::{ApiErrorEnvelope, UserRole};

pub const STATUS_UNAUTHORIZED: u16 = 401;
pub const STATUS_FORBIDDEN: u16 = 403;

/// Auth rejection tuple `(status_code, envelope)`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthErrorResponse {
    pub status: u16,
    pub body: ApiErrorEnvelope,
}

/// Authenticated actor identity extracted from `x-user-id` and `x-user-role`.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AuthContext {
    pub user_id: String,
    pub user_role: UserRole,
}

/// Port of `requireRole` (`lib/rbac.ts:5`).
pub fn require_role(
    user_role_header: Option<&str>,
    allowed_roles: &[UserRole],
) -> Result<(), AuthErrorResponse> {
    let valid = user_role_header
        .and_then(UserRole::parse)
        .is_some_and(|role| allowed_roles.contains(&role));
    if !valid {
        return Err(AuthErrorResponse {
            status: STATUS_FORBIDDEN,
            body: ApiErrorEnvelope::new("forbidden", "Akses ditolak."),
        });
    }
    Ok(())
}

/// Port of `requireAuth` (`lib/rbac.ts:18`).
pub fn require_auth(
    user_id_header: Option<&str>,
    user_role_header: Option<&str>,
) -> Result<AuthContext, AuthErrorResponse> {
    let (Some(user_id), Some(role_raw)) = (user_id_header, user_role_header) else {
        return Err(unauthorized_response());
    };
    if user_id.is_empty() || role_raw.is_empty() {
        return Err(unauthorized_response());
    }
    let Some(user_role) = UserRole::parse(role_raw) else {
        return Err(unauthorized_response());
    };
    Ok(AuthContext {
        user_id: user_id.to_string(),
        user_role,
    })
}

fn unauthorized_response() -> AuthErrorResponse {
    AuthErrorResponse {
        status: STATUS_UNAUTHORIZED,
        body: ApiErrorEnvelope::new(
            "unauthorized",
            "Akses ditolak. Silakan login terlebih dahulu.",
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn enforces_roles_and_auth_headers() {
        assert!(require_role(Some("owner"), &[UserRole::Owner]).is_ok());
        let err = require_role(Some("cashier"), &[UserRole::Owner]).unwrap_err();
        assert_eq!(err.status, 403);
        assert_eq!(err.body.error.code, "forbidden");
        assert_eq!(err.body.error.message, "Akses ditolak.");

        let missing = require_auth(None, Some("owner")).unwrap_err();
        assert_eq!(missing.status, 401);
        assert_eq!(
            missing.body.error.message,
            "Akses ditolak. Silakan login terlebih dahulu."
        );

        let ctx = require_auth(Some("u-1"), Some("agent_operator")).unwrap();
        assert_eq!(ctx.user_id, "u-1");
        assert_eq!(ctx.user_role, UserRole::AgentOperator);
    }
}
