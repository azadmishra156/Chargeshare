import MapView, { Marker } from 'react-native-maps';
import { useRouter } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { AppHeader } from '@/components/app-header';
import { LoadingIndicator } from '@/components/loading-indicator';
import { Notice } from '@/components/notice';
import { PrimaryButton } from '@/components/primary-button';
import { ScreenContainer } from '@/components/screen-container';
import { SecondaryButton } from '@/components/secondary-button';
import { getDriverLocation, LocationAccessError, openLocationSettings, type DriverLocation } from '@/services/location';
import { DISTANCE_BAND_LABEL, useNearbyChargers, type ChargerPowerType, type NearbyCharger } from '@/services/discovery';
import { CONNECTOR_TYPES, type ConnectorType, useVehicles } from '@/services/vehicles';
import { getUserMessage } from '@/services/api';
import { getAuthSession } from '@/services/auth';
import { colors, radius, spacing, typography } from '@/theme';

type ViewMode = 'LIST' | 'MAP';

export default function DiscoveryScreen() {
  const router = useRouter();
  const vehicles = useVehicles();
  const [location, setLocation] = useState<DriverLocation | null>(null);
  const [searchCenter, setSearchCenter] = useState<DriverLocation | null>(null);
  const [locationError, setLocationError] = useState<LocationAccessError | null>(null);
  const [mode, setMode] = useState<ViewMode>('LIST');
  const [powerType, setPowerType] = useState<ChargerPowerType | undefined>();
  const [connectorType, setConnectorType] = useState<ConnectorType | undefined>();
  const [vehicleId, setVehicleId] = useState<string | undefined>();
  const [maxPrice, setMaxPrice] = useState<number | undefined>();
  const [minPower, setMinPower] = useState<number | undefined>();
  const [radius, setRadius] = useState(10_000);
  const [selectedChargerId, setSelectedChargerId] = useState<string | null>(null);
  const mapMoveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const center = searchCenter ?? location;
  const query = useMemo(() => center ? ({
    latitude: center.latitude,
    longitude: center.longitude,
    radiusMeters: radius,
    powerType,
    connectorType,
    vehicleId,
    minPowerKw: minPower,
    maxPricePerKwhPaise: maxPrice,
  }) : null, [center, radius, powerType, connectorType, vehicleId, minPower, maxPrice]);
  const nearby = useNearbyChargers(query);
  const chargers = Array.from(new Map(
    (nearby.data?.pages.flatMap((page) => page.results) ?? []).map((item) => [item.id, item]),
  ).values()).filter((item) =>
    !connectorType || item.connectors.some((connector) => connector.type === connectorType),
  );

  const locate = async () => {
    const session = getAuthSession();
    const generation = session.getGeneration();
    setLocationError(null);
    try {
      const next = await getDriverLocation();
      if (generation !== session.getGeneration() || !session.getAccessToken()) return;
      setLocation(next);
      setSearchCenter(next);
    } catch (error) {
      if (generation !== session.getGeneration() || !session.getAccessToken()) return;
      setLocationError(error instanceof LocationAccessError ? error : new LocationAccessError('Could not get your location.'));
    }
  };
  useEffect(() => () => {
    if (mapMoveTimer.current) clearTimeout(mapMoveTimer.current);
  }, []);

  const onMapRegionChanged = (region: { latitude: number; longitude: number }) => {
    if (mapMoveTimer.current) clearTimeout(mapMoveTimer.current);
    mapMoveTimer.current = setTimeout(() => {
      setSearchCenter((current) => current &&
        Math.abs(current.latitude - region.latitude) < 0.001 &&
        Math.abs(current.longitude - region.longitude) < 0.001
        ? current
        : { latitude: region.latitude, longitude: region.longitude, accuracy: null });
    }, 400);
  };

  return (
    <ScreenContainer header={<AppHeader title="Find chargers" onBack={() => router.back()} />}>
      <Text style={styles.heading}>Nearby charging</Text>
      <Text style={styles.body}>ChargeShare uses your current location once to find nearby verified chargers. It does not track you in the background.</Text>
      {!location && <PrimaryButton label="Use my location" onPress={() => void locate()} />}
      {locationError && (
        <View style={styles.group}>
          <Notice tone="error" message={locationError.message} />
          {locationError.canOpenSettings && <SecondaryButton label="Open Settings" onPress={() => void openLocationSettings()} />}
          <SecondaryButton label="Try location again" onPress={() => void locate()} />
        </View>
      )}
      {center && <Text style={styles.caption}>Search center: {center.latitude.toFixed(4)}, {center.longitude.toFixed(4)} · within {radius / 1000} km</Text>}

      {location && <View style={styles.group}>
        <Text style={styles.label}>Power</Text>
        <View style={styles.chips}>
          {(['AC', 'DC', 'AC_DC'] as const).map((value) => <Chip key={value} label={value.replace('_', ' / ')} selected={powerType === value} onPress={() => setPowerType(powerType === value ? undefined : value)} />)}
        </View>
        <Text style={styles.label}>Connector</Text>
        <View style={styles.chips}>
          {CONNECTOR_TYPES.map((value) => <Chip key={value} label={value.replaceAll('_', ' ')} selected={connectorType === value} onPress={() => setConnectorType(connectorType === value ? undefined : value)} />)}
        </View>
        {!!vehicles.data?.length && <>
          <Text style={styles.label}>Vehicle compatibility</Text>
          <View style={styles.chips}>
            {vehicles.data.map((vehicle) => <Chip key={vehicle.id} label={`${vehicle.brand} ${vehicle.model}`} selected={vehicleId === vehicle.id} onPress={() => setVehicleId(vehicleId === vehicle.id ? undefined : vehicle.id)} />)}
          </View>
        </>}
        <Text style={styles.label}>Radius</Text>
        <View style={styles.chips}>{[5_000, 10_000, 25_000, 50_000].map((value) => <Chip key={value} label={`${value / 1000} km`} selected={radius === value} onPress={() => setRadius(value)} />)}</View>
        <Text style={styles.label}>Minimum charging power</Text>
        <View style={styles.chips}>{[{ label: 'Any', value: undefined }, { label: '7 kW', value: 7 }, { label: '22 kW', value: 22 }, { label: '50 kW', value: 50 }].map((item) => <Chip key={item.label} label={item.label} selected={minPower === item.value} onPress={() => setMinPower(item.value)} />)}</View>
        <Text style={styles.label}>Maximum price</Text>
        <View style={styles.chips}>{[{ label: 'Any', value: undefined }, { label: '₹10/kWh', value: 1000 }, { label: '₹15/kWh', value: 1500 }, { label: '₹20/kWh', value: 2000 }].map((item) => <Chip key={item.label} label={item.label} selected={maxPrice === item.value} onPress={() => setMaxPrice(item.value)} />)}</View>
      </View>}

      {location && <View style={styles.switcher}>
        <Chip label="List" selected={mode === 'LIST'} onPress={() => setMode('LIST')} />
        <Chip label="Map" selected={mode === 'MAP'} onPress={() => setMode('MAP')} />
      </View>}

      {nearby.isPending && location && <LoadingIndicator label="Finding chargers" />}
      {nearby.isError && !nearby.isFetchNextPageError && <>
        <Notice tone="error" message={getUserMessage(nearby.error)} />
        <SecondaryButton label="Retry search" loading={nearby.isFetching} onPress={() => void nearby.refetch()} />
      </>}
      {nearby.isSuccess && chargers.length === 0 && <Notice message="No verified chargers match this search. Try a larger radius or clear a filter." />}

      {location && mode === 'MAP' && (
        <View style={styles.mapWrap}>
          <SecondaryButton label="Recenter on me" onPress={() => setSearchCenter(location)} />
          <MapView
            style={styles.map}
            initialRegion={{ latitude: (center ?? location).latitude, longitude: (center ?? location).longitude, latitudeDelta: 0.08, longitudeDelta: 0.08 }}
            region={{ latitude: (center ?? location).latitude, longitude: (center ?? location).longitude, latitudeDelta: 0.08, longitudeDelta: 0.08 }}
            showsUserLocation={false}
            onRegionChangeComplete={onMapRegionChanged}
          >
            <Marker coordinate={{ latitude: location.latitude, longitude: location.longitude }} title="Your location" pinColor={colors.primary} />
            {chargers.map((charger) => <Marker
              key={charger.id}
              coordinate={{ latitude: charger.mapLatitude, longitude: charger.mapLongitude }}
              title={charger.title}
              description={`${charger.locality}, ${charger.city} · approx. location`}
              onPress={() => setSelectedChargerId(charger.id)}
              pinColor={charger.id === selectedChargerId ? '#D97706' : '#08785C'}
            />)}
          </MapView>
          <Notice message="Charger pins are approximate to protect private locations. Exact address and access details are shared only after a booking is accepted." />
          {chargers.find((charger) => charger.id === selectedChargerId) && <ChargerCard
            charger={chargers.find((charger) => charger.id === selectedChargerId)!}
            onPress={() => router.push({ pathname: '/discovery/[id]', params: { id: selectedChargerId! } })}
          />}
          {chargers.length === 0 && nearby.data && <Notice message="No chargers match this map area and filters." />}
          {nearby.isFetchNextPageError && <>
            <Notice tone="error" message={getUserMessage(nearby.error)} />
            <SecondaryButton label="Retry loading map results" loading={nearby.isFetchingNextPage} onPress={() => void nearby.fetchNextPage()} />
          </>}
          {nearby.hasNextPage && !nearby.isFetchNextPageError && <SecondaryButton
            label={`Load more map results (${chargers.length} shown)`}
            loading={nearby.isFetchingNextPage}
            disabled={nearby.isFetchingNextPage}
            onPress={() => void nearby.fetchNextPage()}
          />}
          {nearby.data && !nearby.hasNextPage && chargers.length > 0 && <Notice message={`All ${chargers.length} results for this area are loaded.`} />}
        </View>
      )}

      {location && mode === 'LIST' && <FlatList
        data={chargers}
        keyExtractor={(item) => item.id}
        scrollEnabled={false}
        contentContainerStyle={styles.list}
        renderItem={({ item }) => <ChargerCard charger={item} onPress={() => router.push({ pathname: '/discovery/[id]', params: { id: item.id } })} />}
        ListFooterComponent={nearby.hasNextPage && !nearby.isFetchNextPageError ? <SecondaryButton label="Load more results" loading={nearby.isFetchingNextPage} onPress={() => void nearby.fetchNextPage()} /> : undefined}
      />}
      {mode === 'LIST' && nearby.isFetchNextPageError && <>
        <Notice tone="error" message={getUserMessage(nearby.error)} />
        <SecondaryButton label="Retry loading results" loading={nearby.isFetchingNextPage} onPress={() => void nearby.fetchNextPage()} />
      </>}
    </ScreenContainer>
  );
}

export function ChargerCard({ charger, onPress }: { charger: NearbyCharger; onPress: () => void }) {
  const maxPower = Math.max(...charger.connectors.map((item) => Number(item.maxPowerKw)), 0);
  return <Pressable accessibilityRole="button" onPress={onPress} style={styles.card}>
    <Text style={styles.cardTitle}>{charger.title}</Text>
    <Text style={styles.body}>{charger.locality}, {charger.city}</Text>
    <Text style={styles.caption}>{charger.powerType.replace('_', ' / ')} · up to {maxPower} kW · {DISTANCE_BAND_LABEL[charger.distanceBand]} away</Text>
    <Text style={styles.caption}>₹{(charger.pricePerKwhPaise / 100).toFixed(2)}/kWh{charger.parkingFeePaise ? ` · ₹${(charger.parkingFeePaise / 100).toFixed(2)} parking` : ''}</Text>
    <Text style={styles.caption}>{charger.connectors.map((item) => `${item.type.replaceAll('_', ' ')} ${item.maxPowerKw} kW`).join(' · ')}</Text>
  </Pressable>;
}

function Chip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress} style={[styles.chip, selected && styles.chipSelected]}><Text style={[styles.chipText, selected && styles.chipTextSelected]}>{label}</Text></Pressable>;
}

const styles = StyleSheet.create({
  group: { gap: spacing.sm },
  heading: { ...typography.title, color: colors.text },
  body: { ...typography.body, color: colors.textSecondary },
  caption: { ...typography.caption, color: colors.textSecondary },
  label: { ...typography.label, color: colors.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  switcher: { flexDirection: 'row', gap: spacing.sm },
  chip: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.xl, borderWidth: 1, borderColor: colors.borderStrong, backgroundColor: colors.surface },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipText: { ...typography.caption, color: colors.text },
  chipTextSelected: { color: colors.primary, fontWeight: '700' },
  list: { gap: spacing.md },
  card: { gap: spacing.xs, padding: spacing.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  cardTitle: { ...typography.subtitle, color: colors.text },
  mapWrap: { gap: spacing.md },
  map: { height: 320, width: '100%', borderRadius: radius.lg },
});
