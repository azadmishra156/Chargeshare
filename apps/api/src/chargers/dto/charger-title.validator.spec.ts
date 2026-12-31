import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';
import { CreateChargerDto, UpdateChargerDto } from './charger.dto.js';
import { PUBLIC_CHARGER_TITLE_ADDRESS_MESSAGE } from './charger-title.validator.js';

describe('public charger title validation', () => {
  it.each([
    'EV Charger Near City Mall',
    'Fast DC Charger - Parking Level 2',
    'Apartment EV Charging Point',
  ])('accepts descriptive title: %s', async (title) => {
    const errors = await validate(plainToInstance(UpdateChargerDto, { title }));
    expect(errors).toHaveLength(0);
  });

  it.each([
    '12 Main Street Charger',
    'B-14 MG Rd EV Charger',
    'Flat 302 EV Charger',
    'EV Charger, 560001',
    'EV Charger at Oak Street 24',
  ])('rejects address-like title: %s', async (title) => {
    const errors = await validate(plainToInstance(UpdateChargerDto, { title }));
    expect(errors[0]?.constraints?.publicChargerTitle).toBe(
      PUBLIC_CHARGER_TITLE_ADDRESS_MESSAGE,
    );
  });

  it('applies the same rule to charger creation', async () => {
    const errors = await validate(
      plainToInstance(CreateChargerDto, { title: '12 Main Street Charger' }),
    );
    expect(errors[0]?.constraints?.publicChargerTitle).toBe(
      PUBLIC_CHARGER_TITLE_ADDRESS_MESSAGE,
    );
  });
});
