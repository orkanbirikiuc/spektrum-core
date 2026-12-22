// A place in an order the owner arranges by hand, as text that sorts by its
// bytes. There is always room between two ranks, so moving one record changes
// that record alone, and two devices can each move one without a clash.

const DIGITS: &[u8; 36] = b"0123456789abcdefghijklmnopqrstuvwxyz";

fn digit(byte: u8) -> usize {
    DIGITS.iter().position(|&each| each == byte).unwrap_or(0)
}

pub fn valid(rank: &str) -> bool {
    !rank.is_empty() && !rank.ends_with('0') && rank.bytes().all(|byte| DIGITS.contains(&byte))
}

// The rank of something made at this moment: later ones come after.
pub fn at(millis: i64) -> String {
    let mut left = millis.max(0) as u64;
    let mut digits = [b'0'; 9];
    for place in digits.iter_mut().rev() {
        *place = DIGITS[(left % 36) as usize];
        left /= 36;
    }
    // The last digit is never zero, so that there is room before it.
    format!("{}i", String::from_utf8_lossy(&digits))
}

// A rank after `low` and before `high`, where None is the end on that side.
// With no room between the two, which two equal ranks have not, it is only
// after `low`.
pub fn between(low: Option<&str>, high: Option<&str>) -> String {
    let low = low.unwrap_or_default();
    match high {
        Some(high) if low < high && valid(high) => middle(low.as_bytes(), Some(high.as_bytes())),
        Some(_) => format!("{low}i"),
        None => middle(low.as_bytes(), None),
    }
}

fn middle(low: &[u8], high: Option<&[u8]>) -> String {
    let first = low.first().map_or(0, |&byte| digit(byte));
    let rest = low.get(1..).unwrap_or_default();
    let Some(high) = high else {
        return match first {
            35 => format!("z{}", middle(rest, None)),
            _ => char::from(DIGITS[(first + 37) / 2]).to_string(),
        };
    };
    let top = high.first().map_or(36, |&byte| digit(byte));
    let lead = char::from(DIGITS[first]);
    if first == top {
        format!("{lead}{}", middle(rest, high.get(1..)))
    } else if top - first > 1 {
        char::from(DIGITS[(first + top) / 2]).to_string()
    } else if high.len() > 1 {
        char::from(DIGITS[top]).to_string()
    } else {
        format!("{lead}{}", middle(rest, None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_later_moment_ranks_later() {
        assert!(at(0) < at(1));
        assert!(at(1_796_803_200_000) < at(1_796_803_200_001));
        assert!(valid(&at(1_796_803_200_000)));
    }

    #[test]
    fn there_is_always_room_on_either_side_and_between() {
        for start in [at(1_796_803_200_000), "1".into(), "z".into(), "01".into()] {
            let (mut low, mut high) = (start.clone(), start.clone());
            for _ in 0..200 {
                let before = between(None, Some(&low));
                assert!(before < low && valid(&before), "{before} before {low}");
                low = before;
                let after = between(Some(&high), None);
                assert!(after > high && valid(&after), "{after} after {high}");
                high = after;
            }
        }
        // Always into the same gap, from either side.
        for up in [true, false] {
            let (mut low, mut high) = ("a".to_owned(), "b".to_owned());
            for _ in 0..200 {
                let mid = between(Some(&low), Some(&high));
                assert!(low < mid && mid < high && valid(&mid), "{low} {mid} {high}");
                if up {
                    low = mid;
                } else {
                    high = mid;
                }
            }
        }
    }

    #[test]
    fn equal_ranks_still_give_one_that_comes_after() {
        assert!(between(Some("abc"), Some("abc")).as_str() > "abc");
        assert!(between(Some("b"), Some("a")).as_str() > "b");
    }
}
