import { Controller, type Control, type FieldPath, type FieldValues } from 'react-hook-form';

import { AppTextInput, type AppTextInputProps } from './app-text-input';

interface FormTextInputProps<Input extends FieldValues, Output> extends Omit<
  AppTextInputProps,
  'value' | 'onChangeText' | 'onBlur' | 'error' | 'ref'
> {
  control: Control<Input, unknown, Output>;
  name: FieldPath<Input>;
}

/** An AppTextInput bound to a React Hook Form field. */
export function FormTextInput<Input extends FieldValues, Output>({
  control,
  name,
  ...inputProps
}: FormTextInputProps<Input, Output>) {
  return (
    <Controller
      control={control}
      name={name}
      render={({ field, fieldState }) => (
        <AppTextInput
          {...inputProps}
          ref={field.ref}
          value={field.value}
          onChangeText={field.onChange}
          onBlur={field.onBlur}
          error={fieldState.error?.message}
        />
      )}
    />
  );
}
