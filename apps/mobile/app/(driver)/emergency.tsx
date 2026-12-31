import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getUserMessage } from '@/services/api';
import { getAuthSession } from '@/services/auth';
import { useCurrentEmergencyRequest, useEmergencyMutations, useEmergencyRequest } from '@/services/emergency';
import { getDriverLocation, LocationAccessError, openLocationSettings } from '@/services/location';
import { getDriverSocket } from '@/services/realtime';
import { useVehicles } from '@/services/vehicles';
import { colors, radius, spacing, typography } from '@/theme';

export default function EmergencyScreen() {
  const router = useRouter();
  const vehicles = useVehicles();
  const mutations = useEmergencyMutations();
  const current = useCurrentEmergencyRequest();
  const creating = useRef(false);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [selectedRequestId, setRequestId] = useState<string | null>(null);
  const requestId = selectedRequestId ?? current.data?.id ?? null;
  const [locationError, setLocationError] = useState<LocationAccessError | null>(null);
  const [ended, setEnded] = useState(false);
  const request = useEmergencyRequest(requestId);
  const refetchRequest = request.refetch;

  useEffect(() => {
    const session = getAuthSession();
    const generation = session.getGeneration();
    const socket = getDriverSocket();
    if (!socket) return;
    const refresh = (payload?: { requestId?: string }) => {
      if (generation !== session.getGeneration()) return;
      if (!payload?.requestId || payload.requestId === requestId) void refetchRequest();
    };
    const onEnded = (payload?: { requestId?: string }) => {
      if (generation !== session.getGeneration()) return;
      if (payload?.requestId === requestId) setEnded(true);
      refresh(payload);
    };
    socket.on('emergency.created', refresh);
    socket.on('emergency.accepted', refresh);
    socket.on('emergency.ended', onEnded);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active' && generation === session.getGeneration()) socket.connect();
      else socket.disconnect();
    });
    return () => {
      socket.off('emergency.created', refresh);
      socket.off('emergency.accepted', refresh);
      socket.off('emergency.ended', onEnded);
      appState.remove();
    };
  }, [requestId, refetchRequest]);

  const createRequest = async () => {
    if (!vehicleId || creating.current || current.isPending || current.isError || current.isFetching) return;
    const session = getAuthSession();
    const generation = session.getGeneration();
    const isCurrent = () => generation === session.getGeneration() && !!session.getAccessToken();
    creating.current = true;
    setLocationError(null);
    try {
      const latest = await current.refetch();
      if (!isCurrent()) return;
      if (latest.isError) return;
      if (latest.data) { setRequestId(latest.data.id); return; }
      const location = await getDriverLocation();
      if (!isCurrent()) return;
      const result = await mutations.create.mutateAsync({
        vehicleId,
        latitude: location.latitude,
        longitude: location.longitude,
        radiusMeters: 10_000,
        candidateLimit: 5,
        requestedMinutes: 60,
        idempotencyKey: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
      });
      if (!isCurrent()) return;
      setRequestId(result.id);
      setEnded(false);
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof LocationAccessError) setLocationError(error);
      else void current.refetch();
    } finally {
      creating.current = false;
    }
  };

  const cancel = async () => {
    if (!requestId) return;
    const session = getAuthSession();
    const generation = session.getGeneration();
    setRequestId(requestId);
    await mutations.cancel.mutateAsync(requestId);
    if (generation !== session.getGeneration()) return;
    await refetchRequest();
  };
  const end = async () => {
    if (!requestId) return;
    const session = getAuthSession();
    const generation = session.getGeneration();
    setRequestId(requestId);
    await mutations.end.mutateAsync(requestId);
    if (generation !== session.getGeneration()) return;
    setEnded(true);
    await refetchRequest();
  };

  return <ScreenContainer header={<AppHeader title="Emergency charging" onBack={() => router.back()} />}>
    <Text style={styles.title}>Need a charge now?</Text>
    <Text style={styles.body}>We’ll use your location once and send a request to compatible nearby hosts. Your location is not tracked in the background.</Text>
    {vehicles.isPending && <LoadingIndicator label="Loading your vehicles" />}
    {vehicles.isError && <Notice tone="error" message={getUserMessage(vehicles.error)} />}
    {vehicles.data?.length === 0 && <Notice message="Add an EV before requesting emergency charging." />}
    {!requestId && vehicles.data?.map((vehicle) => <View key={vehicle.id} style={[styles.vehicle, vehicle.id === vehicleId && styles.vehicleSelected]}>
      <Text style={styles.vehicleName}>{vehicle.brand} {vehicle.model}</Text>
      <Text style={styles.caption}>{vehicle.connectorTypes.map((item) => item.replaceAll('_', ' ')).join(' · ')}</Text>
      <SecondaryButton label={vehicle.id === vehicleId ? 'Selected' : 'Choose vehicle'} onPress={() => setVehicleId(vehicle.id)} />
    </View>)}
    {locationError && <>
      <Notice tone="error" message={locationError.message} />
      {locationError.canOpenSettings && <SecondaryButton label="Open Settings" onPress={() => void openLocationSettings()} />}
    </>}
    {mutations.create.isError && <Notice tone="error" message={getUserMessage(mutations.create.error)} />}
    {current.isPending && <LoadingIndicator label="Checking for an active request" />}
    {current.isError && <><Notice tone="error" message={getUserMessage(current.error)} /><SecondaryButton label="Retry checking requests" onPress={() => void current.refetch()} /></>}
    {!requestId && <PrimaryButton label="Request nearby charging" disabled={!vehicleId || mutations.create.isPending || current.isPending || current.isFetching || current.isError} loading={mutations.create.isPending} onPress={() => void createRequest()} />}

    {requestId && request.isPending && <LoadingIndicator label="Checking request status" />}
    {requestId && request.isError && <Notice tone="error" message={getUserMessage(request.error)} />}
    {request.data && <>
      <Text style={styles.status}>{ended ? 'COMPLETED' : request.data.status.replaceAll('_', ' ')}</Text>
      {request.data.status === 'PENDING' && <Notice message="Your request is active. We’re waiting for a nearby host. This screen checks for updates automatically." />}
      {request.data.status === 'NO_CANDIDATES' && <Notice tone="error" message="No compatible hosts were available nearby. You can try another time or location." />}
      {request.data.status === 'ACCEPTED' && !ended && request.data.charger && <>
        <Notice tone="success" message="A host accepted your request. The address and access details are now available." />
        <Text style={styles.vehicleName}>{request.data.charger.title}</Text>
        <Text style={styles.body}>{request.data.charger.addressLine1}{request.data.charger.addressLine2 ? `, ${request.data.charger.addressLine2}` : ''}</Text>
        <Text style={styles.body}>{request.data.charger.locality}, {request.data.charger.city}, {request.data.charger.state} {request.data.charger.postalCode}</Text>
        {request.data.charger.vehicleAccessInfo && <Notice message={request.data.charger.vehicleAccessInfo} />}
        <SecondaryButton label="End emergency session" loading={mutations.end.isPending} onPress={() => void end()} />
      </>}
      {request.data.status === 'PENDING' && <SecondaryButton label="Cancel request" loading={mutations.cancel.isPending} onPress={() => void cancel()} />}
      {(ended || ['COMPLETED', 'CANCELLED', 'EXPIRED', 'NO_CANDIDATES'].includes(request.data.status)) && <SecondaryButton label="Start another request" onPress={() => { setRequestId(null); setEnded(false); void current.refetch(); }} />}
    </>}
    {mutations.cancel.isError && <Notice tone="error" message={getUserMessage(mutations.cancel.error)} />}
    {mutations.end.isError && <Notice tone="error" message={getUserMessage(mutations.end.error)} />}
    <Notice message="Offers are delivered to hosts. When one accepts, this request changes to Accepted; the driver API has no separate offer accept or reject action." />
  </ScreenContainer>;
}

const styles = StyleSheet.create({
  title: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textSecondary },
  status: { ...typography.subtitle, color: colors.primary },
  vehicle: { gap: spacing.sm, padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  vehicleSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  vehicleName: { ...typography.subtitle, color: colors.text },
});
