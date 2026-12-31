import { act, fireEvent, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import { renderRouter, screen, testRouter } from 'expo-router/testing-library';
import { Alert } from 'react-native';

import { getQueryClient } from '@/lib/query-client';
import { api } from '@/services/api';
import { resetAuthSessionForTests } from '@/services/auth';
import { resetDriverAuthForTests } from '@/services/auth/driver-auth';
import { useAppStore } from '@/store/app-store';
import { useAuthStore } from '@/store/auth-store';
import { installFakeApi, type FakeApi } from '@/test-utils/fake-api';
import { memoryTokenStorage } from '@/test-utils/memory-token-storage';

jest.mock('@/services/auth/refresh-token-storage', () => ({
  refreshTokenStorage: jest.requireActual('@/test-utils/memory-token-storage').memoryTokenStorage,
}));

const APP_DIR = './app';
const PHONE = '+919876543210';
const PASSWORD = 'long enough password';

let fake: FakeApi;

beforeAll(() => {
  process.env.EXPO_PUBLIC_API_URL = 'https://api.example.test';
});

beforeEach(() => {
  fake = installFakeApi();
  memoryTokenStorage.reset();
  resetAuthSessionForTests();
  resetDriverAuthForTests();
  getQueryClient().clear();
  useAppStore.setState({ isReady: false });
  useAuthStore.setState({ status: 'restoring' });
});

afterEach(() => jest.restoreAllMocks());

async function start(initialUrl = '/') {
  await renderRouter(APP_DIR, { initialUrl });
  await waitFor(() => expect(useAppStore.getState().isReady).toBe(true));
}

async function openWelcome() {
  await start();
  await waitFor(() => expect(screen).toHavePathname('/welcome'));
}

async function fillLogin(phone: string, password: string) {
  await fireEvent.changeText(screen.getByLabelText('Mobile number'), phone);
  await fireEvent.changeText(screen.getByLabelText('Password'), password);
  await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));
}

describe('first launch', () => {
  it('shows the welcome screen, not the driver area', async () => {
    await openWelcome();

    expect(screen.getByText('Find EV charging when you need it.')).toBeOnTheScreen();
    expect(screen).toHaveSegments(['(auth)', 'welcome']);
    expect(fake.requests).toHaveLength(0);
  });

  it('keeps a signed-out driver out of the driver screens', async () => {
    await start('/home');

    await waitFor(() => expect(screen).toHavePathname('/welcome'));
    expect(screen.queryByText('Log out')).toBeNull();
  });
});

describe('welcome screen', () => {
  it('opens registration from "Get Started"', async () => {
    await openWelcome();
    await fireEvent.press(screen.getByRole('button', { name: 'Get Started' }));

    expect(screen).toHavePathname('/register');
    expect(screen.getByText('Join as a driver')).toBeOnTheScreen();
  });

  it('opens login from "I already have an account"', async () => {
    await openWelcome();
    await fireEvent.press(screen.getByRole('button', { name: 'I already have an account' }));

    expect(screen).toHavePathname('/login');
  });
});

describe('login and registration screens', () => {
  it('shows the restart warning when replacement protection and abandoned-session cleanup fail', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await openWelcome();
    await testRouter.push('/login');
    memoryTokenStorage.reset('previous-account-refresh');
    const original = jest.mocked(memoryTokenStorage.setLogoutIntents).getMockImplementation()!;
    jest.mocked(memoryTokenStorage.setLogoutIntents).mockRejectedValue(new Error('storage unavailable'));
    fake.override((request) => request.path === '/auth/native/logout' ? { status: 500 } : undefined);
    try {
      await fillLogin('9876543210', PASSWORD);
      await waitFor(() => expect(screen.getByText(/previous account.*may restore after restart/)).toBeOnTheScreen());
      expect(useAuthStore.getState().status).toBe('signedOut');
      expect(memoryTokenStorage.peek()).toBe('previous-account-refresh');
    } finally {
      jest.mocked(memoryTokenStorage.setLogoutIntents).mockImplementation(original);
    }
  });
  it('link to each other without growing the history', async () => {
    await openWelcome();
    await testRouter.push('/login');
    await fireEvent.press(screen.getByRole('link', { name: /Create an account/ }));
    expect(screen).toHavePathname('/register');

    await fireEvent.press(screen.getByRole('link', { name: /Log in/ }));
    expect(screen).toHavePathname('/login');

    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));
    expect(screen).toHavePathname('/welcome');
  });

  it('go back to the welcome screen when opened directly', async () => {
    await start('/login');
    await fireEvent.press(screen.getByRole('button', { name: 'Go back' }));

    await waitFor(() => expect(screen).toHavePathname('/welcome'));
  });
});

describe('login', () => {
  it('shows what is missing and sends nothing', async () => {
    await start('/login');
    await fireEvent.press(screen.getByRole('button', { name: 'Log in' }));

    expect(await screen.findByText('Enter your mobile number.')).toBeOnTheScreen();
    expect(screen.getByText('Enter your password.')).toBeOnTheScreen();
    expect(fake.calls('POST', '/auth/native/login')).toHaveLength(0);
  });

  it('rejects an invalid mobile number before sending anything', async () => {
    await start('/login');
    await fillLogin('12345', PASSWORD);

    expect(await screen.findByText('Enter a valid 10-digit Indian mobile number.')).toBeOnTheScreen();
    expect(fake.calls('POST', '/auth/native/login')).toHaveLength(0);
  });

  it('signs in, shows the profile from the API and stores the refresh token', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await start('/login');
    await fillLogin('98765 43210', PASSWORD);

    expect(await screen.findByText('Hello, Asha Rao')).toBeOnTheScreen();
    expect(screen).toHavePathname('/home');
    expect(screen.getByText(PHONE)).toBeOnTheScreen();
    expect(fake.calls('POST', '/auth/native/login')[0]!.body).toEqual({ phone: PHONE, password: PASSWORD });
    expect(memoryTokenStorage.peek()).toBe('refresh-1');
  });

  it('explains a wrong password without repeating it', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await start('/login');
    await fillLogin(PHONE, 'the wrong password');

    expect(await screen.findByText('The mobile number or password is incorrect.')).toBeOnTheScreen();
    expect(screen.queryByText(/the wrong password/)).toBeNull();
    expect(screen).toHavePathname('/login');
    expect(memoryTokenStorage.peek()).toBeNull();
  });

  it('explains when the API cannot be reached', async () => {
    await start('/login');
    fake.setOffline(true);
    await fillLogin(PHONE, PASSWORD);

    expect(await screen.findByText(/We can’t reach ChargeShare/)).toBeOnTheScreen();
  });
});

describe('registration', () => {
  async function fillRegistration(phone = '98765 43210') {
    await fireEvent.changeText(screen.getByLabelText('Full name'), 'Asha Rao');
    await fireEvent.changeText(screen.getByLabelText('Mobile number'), phone);
    await fireEvent.changeText(screen.getByLabelText('Password'), PASSWORD);
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), PASSWORD);
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));
  }

  it('creates the account and sends the driver to login with a success message', async () => {
    await start('/register');
    await fillRegistration();

    expect(await screen.findByText('Your account is ready. Log in to continue.')).toBeOnTheScreen();
    expect(screen).toHavePathname('/login');
    expect(fake.calls('POST', '/auth/native/register')[0]!.body).toEqual({
      phone: PHONE,
      password: PASSWORD,
      displayName: 'Asha Rao',
    });
    expect(memoryTokenStorage.peek()).toBeNull();
  });

  it('checks that the passwords match on the device', async () => {
    await start('/register');
    await fireEvent.changeText(screen.getByLabelText('Password'), PASSWORD);
    await fireEvent.changeText(screen.getByLabelText('Confirm password'), 'something else');
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('The passwords don’t match.')).toBeOnTheScreen();
    expect(fake.calls('POST', '/auth/native/register')).toHaveLength(0);
  });

  it('enforces the password policy of the API', async () => {
    await start('/register');
    await fireEvent.changeText(screen.getByLabelText('Password'), 'short');
    await fireEvent.press(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Use at least 12 characters.')).toBeOnTheScreen();
  });

  it('points to login when the mobile number is taken', async () => {
    fake.addDriver(PHONE, PASSWORD);
    await start('/register');
    await fillRegistration();

    expect(
      await screen.findByText('An account with this mobile number already exists. Log in instead.'),
    ).toBeOnTheScreen();
    expect(screen).toHavePathname('/register');
  });
});

describe('app restart', () => {
  it('restores a saved session and opens the driver home', async () => {
    fake.addDriver(PHONE, PASSWORD);
    memoryTokenStorage.reset(fake.sessionFor(PHONE).refreshToken);

    await start();

    expect(await screen.findByText('Hello, Asha Rao')).toBeOnTheScreen();
    expect(screen).toHavePathname('/home');
    expect(memoryTokenStorage.peek()).toBe('refresh-2');
  });

  it('forgets a session the API refuses and shows the welcome screen', async () => {
    fake.addDriver(PHONE, PASSWORD);
    const saved = fake.sessionFor(PHONE).refreshToken;
    fake.override((request) =>
      request.path === '/auth/native/refresh' ? { status: 401, data: { message: 'x' } } : undefined,
    );
    memoryTokenStorage.reset(saved);

    await openWelcome();

    expect(memoryTokenStorage.peek()).toBeNull();
  });

  it('offers to try again when the API cannot be reached, keeping the session', async () => {
    fake.addDriver(PHONE, PASSWORD);
    memoryTokenStorage.reset(fake.sessionFor(PHONE).refreshToken);
    fake.setOffline(true);

    await start();
    expect(await screen.findByText('We can’t reach ChargeShare')).toBeOnTheScreen();

    fake.setOffline(false);
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Hello, Asha Rao')).toBeOnTheScreen();
  });
});

describe('signed-in driver', () => {
  beforeEach(() => {
    fake.addDriver(PHONE, PASSWORD);
    memoryTokenStorage.reset(fake.sessionFor(PHONE).refreshToken);
  });

  it('cannot open the login screen again', async () => {
    await start();
    await screen.findByText('Hello, Asha Rao');

    await act(() => router.push('/login'));

    await waitFor(() => expect(screen).toHavePathname('/home'));
  });

  it('logs out: ends the session, clears the device and closes the driver screens', async () => {
    await start();
    await screen.findByText('Hello, Asha Rao');

    await fireEvent.press(screen.getByRole('button', { name: 'Log out' }));

    await waitFor(() => expect(screen).toHavePathname('/welcome'));
    await waitFor(() => expect(fake.isFamilyRevoked('refresh-2')).toBe(true));
    expect(memoryTokenStorage.peek()).toBeNull();
    expect(getQueryClient().getQueryData(['profile', 'me'])).toBeUndefined();

    await act(() => router.push('/home'));
    await waitFor(() => expect(screen).toHavePathname('/welcome'));
  });

  it('warns when home logout removes the device token but server revocation is unconfirmed', async () => {
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await start();
    await screen.findByText('Hello, Asha Rao');
    fake.override((request) =>
      request.path === '/auth/native/logout' ? { status: 500 } : undefined,
    );

    await fireEvent.press(screen.getByRole('button', { name: 'Log out' }));

    await waitFor(() => expect(screen).toHavePathname('/welcome'));
    expect(alert).toHaveBeenCalledWith(
      'Signed out locally',
      'The device token was removed. Server revocation is pending and will be retried on startup.',
    );
    expect(memoryTokenStorage.peek()).toBeNull();
  });

  it('returns to the welcome screen when the session ends on the server', async () => {
    await start();
    await screen.findByText('Hello, Asha Rao');
    fake.expireAccessTokens();
    fake.override((request) =>
      request.path === '/auth/native/refresh' ? { status: 401, data: { message: 'x' } } : undefined,
    );

    // Not awaited: the router's tests run on fake timers, which waitFor advances.
    void api.get('/users/me').catch(() => undefined);

    await waitFor(() => expect(screen).toHavePathname('/welcome'));
    expect(memoryTokenStorage.peek()).toBeNull();
  });
});

it('shows a way back for an unknown address', async () => {
  await start('/does-not-exist');

  expect(screen.getByText('This page doesn’t exist.')).toBeOnTheScreen();
});
