import { loginSchema, registerSchema, toRegisterRequest, type RegisterInput } from '../auth-validation';
import { toIndianE164 } from '../phone';

const validForm: RegisterInput = {
  fullName: ' Test Driver ',
  phone: '98765 43210',
  password: 'long enough password',
  confirmPassword: 'long enough password',
};

/** The first message per field, which is what the form shows. */
function errorsFor(changes: Partial<RegisterInput>): Record<string, string> {
  const result = registerSchema.safeParse({ ...validForm, ...changes });
  const errors: Record<string, string> = {};
  for (const issue of result.error?.issues ?? []) errors[String(issue.path[0])] ??= issue.message;
  return errors;
}

describe('toIndianE164', () => {
  it.each(['9876543210', '+919876543210', '919876543210', '09876543210', '+91 (98765) 432-10'])(
    'accepts %s',
    (input) => expect(toIndianE164(input)).toBe('+919876543210'),
  );

  it.each(['', '5876543210', '987654321', '98765432100', '+449876543210', '98765abcde'])(
    'rejects "%s"',
    (input) => expect(toIndianE164(input)).toBeNull(),
  );
});

describe('loginSchema', () => {
  it('sends the phone number in E.164 form and accepts a password of any length', () => {
    expect(loginSchema.parse({ phone: ' 98765 43210 ', password: 'x' })).toEqual({
      phone: '+919876543210',
      password: 'x',
    });
  });

  it.each(['', 'driver@example.test', '5876543210', '98765'])('rejects the phone "%s"', (phone) =>
    expect(loginSchema.safeParse({ phone, password: 'x' }).success).toBe(false),
  );

  it('gives the same phone messages as registration', () => {
    const messages = (schema: typeof loginSchema | typeof registerSchema, phone: string) =>
      schema.safeParse({ phone }).error?.issues.find((issue) => issue.path[0] === 'phone')?.message;

    for (const phone of ['', '123']) {
      expect(messages(loginSchema, phone)).toBe(messages(registerSchema, phone));
    }
  });
});

describe('registerSchema', () => {
  it('returns the values in the form the API expects', () => {
    expect(registerSchema.parse(validForm)).toEqual({
      ...validForm,
      fullName: 'Test Driver',
      phone: '+919876543210',
    });
  });

  it('names every missing field', () => {
    const empty = { fullName: ' ', phone: '', password: '', confirmPassword: '' };
    expect(errorsFor(empty)).toEqual({
      fullName: 'Enter your full name.',
      phone: 'Enter your mobile number.',
      password: 'Choose a password.',
      confirmPassword: 'Enter your password again.',
    });
  });

  it('applies the password limits of the API', () => {
    const withLength = (length: number) => {
      const password = 'p'.repeat(length);
      return errorsFor({ password, confirmPassword: password });
    };
    expect(withLength(11)).toEqual({ password: 'Use at least 12 characters.' });
    expect(withLength(12)).toEqual({});
    expect(withLength(128)).toEqual({});
    expect(withLength(129)).toEqual({ password: 'Use at most 128 characters.' });
  });

  it('reports different passwords even when another field is invalid', () => {
    expect(errorsFor({ phone: '123', confirmPassword: 'something else' })).toEqual({
      phone: 'Enter a valid 10-digit Indian mobile number.',
      confirmPassword: 'The passwords don’t match.',
    });
  });
});

describe('toRegisterRequest', () => {
  it('sends the name as displayName and never the confirmation', () => {
    const request = toRegisterRequest(registerSchema.parse(validForm));

    expect(request).toEqual({
      phone: '+919876543210',
      password: 'long enough password',
      displayName: 'Test Driver',
    });
    expect(request).not.toHaveProperty('confirmPassword');
    expect(request).not.toHaveProperty('email');
  });
});

describe('loginSchema limits', () => {
  it('follows the API limit for the password length', () => {
    expect(loginSchema.safeParse({ phone: '9876543210', password: 'p'.repeat(128) }).success).toBe(true);
    expect(loginSchema.safeParse({ phone: '9876543210', password: 'p'.repeat(129) }).success).toBe(false);
  });

  it('accepts a number pasted with the +91 prefix', () => {
    expect(loginSchema.parse({ phone: '+91 98765 43210', password: 'x' }).phone).toBe('+919876543210');
  });
});
