
import 'reflect-metadata';

import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { describe, expect, it } from 'vitest';

import {
  AddVerificationDocumentDto,
  CreatePropertyDto,
  UpdatePropertyDto,
  UpsertHostProfileDto,
} from './host.dto.js';

async function invalidProperties(
  dtoClass: new () => object,
  values: Record<string, unknown>,
): Promise<string[]> {
  const instance = plainToInstance(dtoClass, values);
  const errors = await validate(instance);

  return errors.map((error) => error.property);
}

describe('Host DTO validation', () => {
  it('rejects whitespace-only host display names', async () => {
    const invalid = await invalidProperties(UpsertHostProfileDto, {
      displayName: '   ',
    });

    expect(invalid).toContain('displayName');
  });

  it('rejects whitespace-only host descriptions', async () => {
    const invalid = await invalidProperties(UpsertHostProfileDto, {
      description: '   ',
    });

    expect(invalid).toContain('description');
  });

  it('rejects whitespace-only property names during creation', async () => {
    const invalid = await invalidProperties(CreatePropertyDto, {
      name: '   ',
      parkingCapacity: 2,
    });

    expect(invalid).toContain('name');
  });

  it('rejects whitespace-only property descriptions', async () => {
    const invalid = await invalidProperties(CreatePropertyDto, {
      name: 'Valid Property',
      description: '   ',
      parkingCapacity: 2,
    });

    expect(invalid).toContain('description');
  });

  it('rejects whitespace-only access notes', async () => {
    const invalid = await invalidProperties(CreatePropertyDto, {
      name: 'Valid Property',
      accessNotes: '   ',
      parkingCapacity: 2,
    });

    expect(invalid).toContain('accessNotes');
  });

  it('rejects whitespace-only property names during updates', async () => {
    const invalid = await invalidProperties(UpdatePropertyDto, {
      name: '   ',
    });

    expect(invalid).toContain('name');
  });

  it('allows an empty optional description to clear an existing value', async () => {
    const invalid = await invalidProperties(UpdatePropertyDto, {
      description: '',
    });

    expect(invalid).not.toContain('description');
  });

  it('rejects whitespace-only verification document storage keys', async () => {
    const invalid = await invalidProperties(AddVerificationDocumentDto, {
      storageKey: '   ',
      contentType: 'application/pdf',
      byteSize: 1024,
      sha256: 'a'.repeat(64),
    });

    expect(invalid).toContain('storageKey');
  });
});
