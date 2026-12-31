import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import DiscoveryScreen from '../../app/(driver)/discovery/index';

const mockNearby = jest.fn();
jest.mock('@/services/auth', () => ({ getAuthSession: () => ({ getGeneration: () => 1, getAccessToken: () => 'token' }) }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock('react-native-maps', () => {
  const React = jest.requireActual<typeof import('react')>('react');
  const { View } = jest.requireActual<typeof import('react-native')>('react-native');
  return { __esModule: true, default: (props: object) => React.createElement(View, { ...props, testID: 'map' }), Marker: View };
});
jest.mock('@/services/vehicles', () => ({ CONNECTOR_TYPES: [], useVehicles: () => ({ data: [] }) }));
jest.mock('@/services/location', () => ({
  getDriverLocation: async () => ({ latitude: 23.26, longitude: 77.41, accuracy: null }),
  LocationAccessError: class extends Error {}, openLocationSettings: jest.fn(),
}));
jest.mock('@/services/discovery', () => ({
  useNearbyChargers: (query: unknown) => mockNearby(query), DISTANCE_BAND_LABEL: {},
}));

it('updates the displayed and queried center together after panning', async () => {
  mockNearby.mockReturnValue({ isPending: false, isSuccess: true, data: { pages: [] } });
  await render(<DiscoveryScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Use my location' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Map' }));
  await fireEvent(screen.getByTestId('map'), 'regionChangeComplete', { latitude: 23.29, longitude: 77.45 });
  await waitFor(() => expect(screen.getByText(/Search center: 23\.2900, 77\.4500/)).toBeOnTheScreen());
  expect(mockNearby).toHaveBeenLastCalledWith(expect.objectContaining({ latitude: 23.29, longitude: 77.45 }));
});
