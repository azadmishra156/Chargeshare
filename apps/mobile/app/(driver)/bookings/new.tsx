import DateTimePicker, { type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { getUserMessage } from '@/services/api';
import type { NearbyPage } from '@/services/discovery';
import { discoveryKey } from '@/services/discovery';
import { bookingsService, useBookingMutations } from '@/services/bookings';
import { useVehicles, type ConnectorType } from '@/services/vehicles';
import { colors, radius, spacing, typography } from '@/theme';

export default function NewBookingScreen() {
  const router = useRouter();
  const { chargerId } = useLocalSearchParams<{ chargerId: string }>();
  const client = useQueryClient();
  const cached = client.getQueriesData<{ pages: NearbyPage[] }>({ queryKey: discoveryKey });
  const charger = cached.flatMap(([, data]) => data?.pages.flatMap((page) => page.results) ?? []).find((item) => item.id === chargerId);
  const vehicles = useVehicles();
  const [vehicleId, setVehicleId] = useState<string | undefined>();
  const selectedVehicle = vehicles.data?.find((vehicle) => vehicle.id === (vehicleId ?? vehicles.data?.[0]?.id));
  const compatibleConnectors = charger?.connectors.filter((item) => selectedVehicle?.connectorTypes.includes(item.type)) ?? [];
  const [connector, setConnector] = useState<ConnectorType | undefined>();
  const [date, setDate] = useState(() => { const value = new Date(); value.setDate(value.getDate() + 1); value.setHours(10, 0, 0, 0); return value; });
  const [duration, setDuration] = useState(60);
  const [dateOpen, setDateOpen] = useState(false);
  const [timeOpen, setTimeOpen] = useState(false);
  const start = useMemo(() => date.toISOString(), [date]);
  const chosenConnector = connector && compatibleConnectors.some((item) => item.type === connector) ? connector : compatibleConnectors[0]?.type;
  const mutations = useBookingMutations();
  const availability = useMutation({
    mutationFn: () => bookingsService.availability(chargerId, { vehicleId: selectedVehicle!.id, connector: chosenConnector!, startsAt: start, durationMinutes: duration }),
  });

  const updateDate = (_event: DateTimePickerEvent, value?: Date) => {
    setDateOpen(false);
    if (value) { setDate((current) => { const next = new Date(current); next.setFullYear(value.getFullYear(), value.getMonth(), value.getDate()); return next; }); availability.reset(); }
  };
  const updateTime = (_event: DateTimePickerEvent, value?: Date) => {
    setTimeOpen(false);
    if (value) { setDate((current) => { const next = new Date(current); next.setHours(value.getHours(), value.getMinutes(), 0, 0); return next; }); availability.reset(); }
  };
  const submit = () => {
    if (!charger || !selectedVehicle || !chosenConnector) return;
    mutations.create.mutate({ chargerId: charger.id, vehicleId: selectedVehicle.id, connector: chosenConnector!, startsAt: start, durationMinutes: duration }, {
      onSuccess: (booking) => router.replace({ pathname: '/bookings/[id]', params: { id: booking.id } }),
    });
  };

  return <ScreenContainer header={<AppHeader title="Request booking" onBack={() => router.back()} />}>
    {!charger && <Notice tone="error" message="Charger details expired from your search. Return to discovery and select the charger again." />}
    {vehicles.isPending && <LoadingIndicator label="Loading vehicles" />}
    {vehicles.isError && <Notice tone="error" message={getUserMessage(vehicles.error)} />}
    {charger && <>
      <Text style={styles.title}>{charger.title}</Text>
      <Text style={styles.body}>{charger.locality}, {charger.city}</Text>
      <Text style={styles.body}>Listed price: ₹{(charger.pricePerKwhPaise / 100).toFixed(2)}/kWh{charger.parkingFeePaise ? ` · ₹${(charger.parkingFeePaise / 100).toFixed(2)} parking` : ''}</Text>
      <Text style={styles.label}>Vehicle</Text>
      {vehicles.data?.length === 0 && <Notice message="Add a vehicle before requesting a booking." />}
      {vehicles.data?.map((vehicle) => <Option key={vehicle.id} selected={vehicle.id === (vehicleId ?? vehicles.data?.[0]?.id)} label={`${vehicle.brand} ${vehicle.model} · ${vehicle.connectorTypes.length} connectors`} onPress={() => { setVehicleId(vehicle.id); setConnector(undefined); availability.reset(); }} />)}
      <Text style={styles.label}>Compatible connector</Text>
      {compatibleConnectors.length === 0 && <Notice tone="error" message="This vehicle has no connector compatible with this charger." />}
      {compatibleConnectors.map((item) => <Option key={item.type} selected={chosenConnector === item.type} label={`${item.type.replaceAll('_', ' ')} · up to ${item.maxPowerKw} kW`} onPress={() => { setConnector(item.type); availability.reset(); }} />)}
      <Text style={styles.label}>Start time</Text>
      <View style={styles.row}>
        <Option selected label={date.toLocaleDateString()} onPress={() => setDateOpen(true)} />
        <Option selected label={date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} onPress={() => setTimeOpen(true)} />
      </View>
      {dateOpen && <DateTimePicker value={date} mode="date" minimumDate={new Date()} onChange={updateDate} />}
      {timeOpen && <DateTimePicker value={date} mode="time" onChange={updateTime} />}
      <Text style={styles.label}>Duration</Text>
      <View style={styles.row}>{[15, 30, 60, 90, 120, 240, 480].map((value) => <Option key={value} selected={duration === value} label={`${value} min`} onPress={() => { setDuration(value); availability.reset(); }} />)}</View>
      <Text style={styles.caption}>The API permits 15 minutes to the configured maximum. Your start must be in the future.</Text>
      {availability.data && <Notice tone={availability.data.available ? 'success' : 'error'} message={availability.data.available ? 'This slot looks available. The server checks again when you submit.' : availability.data.reason.replaceAll('_', ' ').toLowerCase()} />}
      {availability.isError && <Notice tone="error" message={getUserMessage(availability.error)} />}
      <PrimaryButton label="Check availability" loading={availability.isPending} disabled={!selectedVehicle || !chosenConnector || date <= new Date()} onPress={() => availability.mutate()} />
      {mutations.create.isError && <Notice tone="error" message={getUserMessage(mutations.create.error)} />}
      {mutations.create.isSuccess && <Notice tone="success" message="Booking request created. The host still needs to accept it." />}
      <PrimaryButton label="Send booking request" loading={mutations.create.isPending} disabled={!selectedVehicle || !chosenConnector || date <= new Date()} onPress={submit} />
    </>}
  </ScreenContainer>;
}

function Option({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.option, selected && styles.optionSelected]}><Text style={[styles.optionText, selected && styles.optionTextSelected]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.textSecondary },
  label: { ...typography.label, color: colors.text },
  caption: { ...typography.caption, color: colors.textSecondary },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  option: { padding: spacing.md, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  optionSelected: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  optionText: { ...typography.caption, color: colors.text },
  optionTextSelected: { color: colors.primary, fontWeight: '700' },
});
