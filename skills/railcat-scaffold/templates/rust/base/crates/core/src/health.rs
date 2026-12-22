#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HealthStatus {
    Up,
    Down,
}

impl HealthStatus {
    pub const fn from_ok(ok: bool) -> Self {
        if ok { Self::Up } else { Self::Down }
    }

    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Up => "UP",
            Self::Down => "DOWN",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_check_result_to_status() {
        assert_eq!(HealthStatus::from_ok(true).as_str(), "UP");
        assert_eq!(HealthStatus::from_ok(false).as_str(), "DOWN");
    }
}
