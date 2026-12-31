import { z } from 'zod';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppTextInput } from '@/components/app-text-input';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { colors, radius, spacing, typography } from '@/theme';

import { CONNECTOR_TYPES, type ConnectorType, type Vehicle, type VehicleInput } from '@/services/vehicles';

const schema = z.object({
  brand: z.string().trim().min(1, 'Enter the vehicle brand.').max(80),
  model: z.string().trim().min(1, 'Enter the vehicle model.').max(80),
  variant: z.string().trim().max(80),
  manufacturingYear: z.coerce.number().int().min(1900).max(2100),
  batteryCapacityKwh: z.coerce.number().min(0.01).max(999.99).refine((value) => Number.isInteger(value * 100), 'Use up to two decimal places.'),
  acChargingLimitKw: z.coerce.number().min(0.01).max(999.99).refine((value) => Number.isInteger(value * 100), 'Use up to two decimal places.'),
  dcChargingLimitKw: z.string(),
  connectorTypes: z.array(z.enum(CONNECTOR_TYPES)).min(1, 'Choose at least one connector.'),
  dcChargingSupported: z.boolean(),
}).superRefine((value, context) => {
  if (value.dcChargingSupported) {
    const limit = Number(value.dcChargingLimitKw);
    if (!Number.isFinite(limit) || limit <= 0 || limit > 999.99 || !Number.isInteger(limit * 100)) {
      context.addIssue({ code: 'custom', path: ['dcChargingLimitKw'], message: 'Enter a DC limit between 0.01 and 999.99 kW.' });
    }
  }
});

interface Draft {
  brand: string;
  model: string;
  variant: string;
  manufacturingYear: string;
  batteryCapacityKwh: string;
  acChargingLimitKw: string;
  dcChargingLimitKw: string;
  connectorTypes: ConnectorType[];
  dcChargingSupported: boolean;
}

const emptyDraft: Draft = {
  brand: '', model: '', variant: '', manufacturingYear: String(new Date().getFullYear()),
  batteryCapacityKwh: '', acChargingLimitKw: '', dcChargingLimitKw: '',
  connectorTypes: [], dcChargingSupported: false,
};

function toDraft(vehicle?: Vehicle): Draft {
  if (!vehicle) return emptyDraft;
  return {
    brand: vehicle.brand,
    model: vehicle.model,
    variant: vehicle.variant ?? '',
    manufacturingYear: String(vehicle.manufacturingYear),
    batteryCapacityKwh: String(vehicle.batteryCapacityKwh),
    acChargingLimitKw: String(vehicle.acChargingLimitKw),
    dcChargingLimitKw: vehicle.dcChargingLimitKw == null ? '' : String(vehicle.dcChargingLimitKw),
    connectorTypes: vehicle.connectorTypes,
    dcChargingSupported: vehicle.dcChargingSupported,
  };
}

export function VehicleForm({
  vehicle,
  loading = false,
  error,
  onSubmit,
}: {
  vehicle?: Vehicle;
  loading?: boolean;
  error?: string;
  onSubmit: (input: VehicleInput) => void;
}) {
  const [draft, setDraft] = useState(() => toDraft(vehicle));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const update = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const save = () => {
    const result = schema.safeParse(draft);
    if (!result.success) {
      const next: Record<string, string> = {};
      result.error.issues.forEach((issue) => { next[String(issue.path[0] ?? 'form')] = issue.message; });
      setErrors(next);
      return;
    }
    setErrors({});
    const value = result.data;
    onSubmit({
      brand: value.brand,
      model: value.model,
      ...(value.variant ? { variant: value.variant } : {}),
      manufacturingYear: value.manufacturingYear,
      batteryCapacityKwh: value.batteryCapacityKwh,
      acChargingLimitKw: value.acChargingLimitKw,
      connectorTypes: value.connectorTypes,
      dcChargingSupported: value.dcChargingSupported,
      ...(value.dcChargingSupported ? { dcChargingLimitKw: Number(value.dcChargingLimitKw) } : {}),
    });
  };

  return (
    <View style={styles.form}>
      {error && <Notice tone="error" message={error} />}
      <AppTextInput label="Brand" value={draft.brand} onChangeText={(value) => update('brand', value)} error={errors.brand} maxLength={80} />
      <AppTextInput label="Model" value={draft.model} onChangeText={(value) => update('model', value)} error={errors.model} maxLength={80} />
      <AppTextInput label="Variant (optional)" value={draft.variant} onChangeText={(value) => update('variant', value)} maxLength={80} />
      <AppTextInput label="Manufacturing year" value={draft.manufacturingYear} onChangeText={(value) => update('manufacturingYear', value)} keyboardType="number-pad" error={errors.manufacturingYear} />
      <AppTextInput label="Battery capacity (kWh)" value={draft.batteryCapacityKwh} onChangeText={(value) => update('batteryCapacityKwh', value)} keyboardType="decimal-pad" error={errors.batteryCapacityKwh} />
      <AppTextInput label="AC charging limit (kW)" value={draft.acChargingLimitKw} onChangeText={(value) => update('acChargingLimitKw', value)} keyboardType="decimal-pad" error={errors.acChargingLimitKw} />
      <Text style={styles.label}>Supported connectors</Text>
      <View style={styles.connectors}>
        {CONNECTOR_TYPES.map((connector) => {
          const selected = draft.connectorTypes.includes(connector);
          return (
            <Pressable
              key={connector}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: selected }}
              onPress={() => update('connectorTypes', selected ? draft.connectorTypes.filter((item) => item !== connector) : [...draft.connectorTypes, connector])}
              style={[styles.chip, selected && styles.chipSelected]}
            >
              <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{connector.replaceAll('_', ' ')}</Text>
            </Pressable>
          );
        })}
      </View>
      {errors.connectorTypes && <Text style={styles.error}>{errors.connectorTypes}</Text>}
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: draft.dcChargingSupported }}
        onPress={() => update('dcChargingSupported', !draft.dcChargingSupported)}
        style={styles.dcToggle}
      >
        <Text style={styles.body}>{draft.dcChargingSupported ? '☑' : '☐'}  Vehicle supports DC charging</Text>
      </Pressable>
      {draft.dcChargingSupported && (
        <AppTextInput label="DC charging limit (kW)" value={draft.dcChargingLimitKw} onChangeText={(value) => update('dcChargingLimitKw', value)} keyboardType="decimal-pad" error={errors.dcChargingLimitKw} />
      )}
      <PrimaryButton label={vehicle ? 'Save vehicle' : 'Add vehicle'} loading={loading} onPress={save} />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing.lg },
  label: { ...typography.label, color: colors.text },
  body: { ...typography.body, color: colors.text },
  connectors: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  chip: { borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.xl, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, backgroundColor: colors.surface },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipText: { ...typography.caption, color: colors.text },
  chipTextSelected: { color: colors.primary, fontWeight: '700' },
  dcToggle: { minHeight: 48, justifyContent: 'center' },
  error: { ...typography.caption, color: colors.danger },
});
