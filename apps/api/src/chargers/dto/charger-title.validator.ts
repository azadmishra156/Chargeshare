import {
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from 'class-validator';

export const PUBLIC_CHARGER_TITLE_ADDRESS_MESSAGE =
  'Public charger titles must not include private street addresses.';

const STREET_DESIGNATOR =
  '(?:road|rd\\.?|street|st\\.?|avenue|ave\\.?|lane|ln\\.?|boulevard|blvd\\.?|drive|dr\\.?|highway|hwy\\.?|marg|gali)';

const LEADING_NUMBERED_STREET = new RegExp(
  `^\\s*(?:(?:no\\.?|house|flat|apartment|apt|plot|door|unit)\\s*(?:number|no\\.?|#)?\\s*)?(?:[a-z]-)?#?\\d{1,5}(?:[/-]\\d{1,5})?[a-z]?\\b.{0,80}\\b${STREET_DESIGNATOR}\\b`,
  'i',
);

const NUMBERED_UNIT =
  /\b(?:house|flat|apartment|apt|plot|door|unit)\s*(?:number|no\.?|#)?\s*[:#-]?\s*\d{1,5}(?:[/-]\d{1,5})?[a-z]?\b/i;

const STREET_WITH_TRAILING_NUMBER = new RegExp(
  `\\b${STREET_DESIGNATOR}\\s*(?:no\\.?|#)?\\s*\\d{1,5}[a-z]?\\b`,
  'i',
);

const POSTAL_CODE = /\b(?:\d{6}|\d{5}-\d{4})\b/;

/**
 * Conservative guard for obvious address formats in a public charger title.
 * It intentionally leaves ordinary numbered features (for example, "Parking
 * Level 2") alone unless they also look like a numbered street/unit address.
 */
export function containsStreetAddressLikePattern(title: string): boolean {
  return (
    LEADING_NUMBERED_STREET.test(title) ||
    NUMBERED_UNIT.test(title) ||
    STREET_WITH_TRAILING_NUMBER.test(title) ||
    POSTAL_CODE.test(title)
  );
}

@ValidatorConstraint({ name: 'publicChargerTitle', async: false })
export class PublicChargerTitleConstraint
  implements ValidatorConstraintInterface
{
  validate(value: unknown): boolean {
    return (
      typeof value === 'string' &&
      !containsStreetAddressLikePattern(value)
    );
  }

  defaultMessage(): string {
    return PUBLIC_CHARGER_TITLE_ADDRESS_MESSAGE;
  }
}
