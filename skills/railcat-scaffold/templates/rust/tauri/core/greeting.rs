use std::{error::Error, fmt};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GreetError {
    EmptyName,
}

impl fmt::Display for GreetError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::EmptyName => f.write_str("name must not be empty"),
        }
    }
}

impl Error for GreetError {}

pub fn greet(name: &str) -> Result<String, GreetError> {
    match name.trim() {
        "" => Err(GreetError::EmptyName),
        name => Ok(format!("Hello, {name}!")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn greets_a_trimmed_name_and_rejects_an_empty_one() {
        assert_eq!(greet(" railcat ").as_deref(), Ok("Hello, railcat!"));
        assert_eq!(greet("  "), Err(GreetError::EmptyName));
    }
}
