import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import EmergencyScreen from '../../app/(driver)/emergency';

const mockCurrent = jest.fn();
const mockRequest = jest.fn();
const mockVehicles = jest.fn(() => ({ data: [] as { id: string; brand: string; model: string; connectorTypes: string[] }[], isPending: false }));
const mockCreate = jest.fn();
const mockLocation = jest.fn();
let mockGeneration = 1;
jest.mock('@/services/auth', () => ({ getAuthSession: () => ({ getGeneration: () => mockGeneration, getAccessToken: () => 'token' }) }));
jest.mock('@/services/location', () => ({ getDriverLocation: () => mockLocation(), LocationAccessError: class extends Error {}, openLocationSettings: jest.fn() }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn() }) }));
jest.mock('@/services/vehicles', () => ({ useVehicles: () => mockVehicles() }));
jest.mock('@/services/realtime', () => ({ getDriverSocket: () => null }));
jest.mock('@/services/emergency', () => ({
  useCurrentEmergencyRequest: () => mockCurrent(),
  useEmergencyRequest: (id: string | null) => mockRequest(id),
  useEmergencyMutations: () => ({ create: { mutateAsync: mockCreate }, cancel: {}, end: { mutateAsync: jest.fn().mockResolvedValue({}) } }),
}));

it.each(['PENDING', 'ACCEPTED', 'COMPLETED', 'CANCELLED', 'EXPIRED'])(
  'shows authoritative %s state after screen recreation', async (status) => {
    mockCurrent.mockReturnValue({ data: { id: 'request-1' }, isPending: false, isFetching: false, isError: false });
    mockRequest.mockReturnValue({ data: { id: 'request-1', status }, refetch: jest.fn() });
    await render(<EmergencyScreen />);
    expect(screen.getByText(status)).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Request nearby charging' })).toBeNull();
    await screen.unmount();
    await render(<EmergencyScreen />);
    expect(screen.getByText(status)).toBeOnTheScreen();
    expect(mockRequest).toHaveBeenLastCalledWith('request-1');
  },
);

it('blocks creating a request while recovery fails', async () => {
  mockCurrent.mockReturnValue({ isPending: false, isFetching: false, isError: true, error: new Error('offline'), refetch: jest.fn() });
  mockRequest.mockReturnValue({ refetch: jest.fn() });
  await render(<EmergencyScreen />);
  expect(screen.getByRole('button', { name: 'Request nearby charging' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Retry checking requests' })).toBeOnTheScreen();
});

it('does not dispatch an emergency request after the account changes during location acquisition', async () => {
  mockGeneration = 1;
  mockCreate.mockReset();
  mockVehicles.mockReturnValue({ data: [{ id: 'vehicle-A', brand: 'Test', model: 'Car', connectorTypes: [] }], isPending: false });
  mockCurrent.mockReturnValue({ data: null, isPending: false, isFetching: false, isError: false, refetch: jest.fn().mockResolvedValue({ data: null }) });
  mockRequest.mockReturnValue({ refetch: jest.fn() });
  let release!: (value: { latitude: number; longitude: number }) => void;
  mockLocation.mockReturnValue(new Promise((resolve) => { release = resolve; }));
  await render(<EmergencyScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'Choose vehicle' }));
  await fireEvent.press(screen.getByRole('button', { name: 'Request nearby charging' }));
  await waitFor(() => expect(mockLocation).toHaveBeenCalled());
  mockGeneration = 2;
  release({ latitude: 23.26, longitude: 77.41 });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(mockCreate).not.toHaveBeenCalled();
  mockVehicles.mockReturnValue({ data: [], isPending: false });
});

it('keeps a recovered request visible when the current-request query becomes empty after completion', async () => {
  mockCurrent.mockReturnValue({ data: { id: 'request-1' }, isPending: false, isFetching: false, isError: false });
  mockRequest.mockReturnValue({ data: { id: 'request-1', status: 'ACCEPTED', charger: { title: 'Test' } }, refetch: jest.fn() });
  await render(<EmergencyScreen />);
  await fireEvent.press(screen.getByRole('button', { name: 'End emergency session' }));
  mockCurrent.mockReturnValue({ data: null, isPending: false, isFetching: false, isError: false });
  mockRequest.mockReturnValue({ data: { id: 'request-1', status: 'COMPLETED' }, refetch: jest.fn() });
  await screen.rerender(<EmergencyScreen />);
  expect(screen.getByText('COMPLETED')).toBeOnTheScreen();
  expect(mockRequest).toHaveBeenLastCalledWith('request-1');
});
