'use client';

import { useForm } from 'react-hook-form';
import { AlertCircle } from 'lucide-react';
import { useState } from 'react';

type FormValues = Record<string, string | boolean>;

interface FieldConfig {
  id: string;
  label: string;
  type: 'text' | 'select' | 'checkbox' | 'textarea';
  options?: { value: string; label: string }[];
  requiredWhen: (formValues: FormValues) => boolean;
  errorText: string;
  placeholder?: string;
}

interface ConditionalFormProps {
  fields: FieldConfig[];
  onSubmit: (data: FormValues) => void;
  title?: string;
}

export default function ConditionalForm({
  fields,
  onSubmit,
  title,
}: ConditionalFormProps) {
  const { register, handleSubmit, watch, formState: { errors }, reset } = useForm({
    defaultValues: fields.reduce((acc, field) => {
      acc[field.id] = field.type === 'checkbox' ? false : '';
      return acc;
    }, {} as FormValues),
  });

  const [attemptedSubmit, setAttemptedSubmit] = useState(false);
  const formValues = watch();

  const getFieldError = (field: FieldConfig): string | null => {
    if (!attemptedSubmit) return null;

    const isRequired = field.requiredWhen(formValues);
    const isEmpty = !formValues[field.id] || formValues[field.id] === '';

    if (isRequired && isEmpty) {
      return field.errorText;
    }

    return null;
  };

  const isFieldVisible = (field: FieldConfig): boolean => {
    return field.requiredWhen(formValues);
  };

  const handleFormSubmit = (data: FormValues) => {
    setAttemptedSubmit(true);

    // Validate all conditionally required fields
    const hasErrors = fields.some((field) => {
      const isRequired = field.requiredWhen(formValues);
      const isEmpty = !formValues[field.id] || formValues[field.id] === '';
      return isRequired && isEmpty;
    });

    if (!hasErrors) {
      onSubmit(data);
      setAttemptedSubmit(false);
      reset();
    }
  };

  return (
    <div className="w-full max-w-md mx-auto p-6">
      {title && <h2 className="text-2xl font-bold mb-6">{title}</h2>}

      <form onSubmit={handleSubmit(handleFormSubmit)} className="space-y-5">
        {fields.map((field) => {
          const isVisible = isFieldVisible(field);
          const error = getFieldError(field);
          const hasError = !!error;

          if (!isVisible) return null;

          return (
            <div key={field.id} className="space-y-2">
              <label htmlFor={field.id} className="block text-sm font-medium text-gray-700">
                {field.label}
                {field.requiredWhen({}) && (
                  <span className="text-red-500 ml-1">*</span>
                )}
              </label>

              {field.type === 'text' && (
                <input
                  {...register(field.id)}
                  type="text"
                  placeholder={field.placeholder}
                  className={`w-full px-3 py-2 border rounded-md text-sm transition-colors ${
                    hasError
                      ? 'border-red-500 ring-1 ring-red-500'
                      : 'border-gray-300 focus:ring-1 focus:ring-gray-400'
                  } focus:outline-none`}
                />
              )}

              {field.type === 'textarea' && (
                <textarea
                  {...register(field.id)}
                  placeholder={field.placeholder}
                  rows={3}
                  className={`w-full px-3 py-2 border rounded-md text-sm transition-colors ${
                    hasError
                      ? 'border-red-500 ring-1 ring-red-500'
                      : 'border-gray-300 focus:ring-1 focus:ring-gray-400'
                  } focus:outline-none`}
                />
              )}

              {field.type === 'select' && (
                <select
                  {...register(field.id)}
                  className={`w-full px-3 py-2 border rounded-md text-sm transition-colors ${
                    hasError
                      ? 'border-red-500 ring-1 ring-red-500'
                      : 'border-gray-300 focus:ring-1 focus:ring-gray-400'
                  } focus:outline-none`}
                >
                  <option value="">Select an option</option>
                  {field.options?.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              )}

              {field.type === 'checkbox' && (
                <div className="flex items-center space-x-2">
                  <input
                    {...register(field.id)}
                    type="checkbox"
                    className="w-4 h-4 border-gray-300 rounded focus:ring-2 focus:ring-gray-400"
                  />
                  <label htmlFor={field.id} className="text-sm text-gray-700">
                    {field.label}
                  </label>
                </div>
              )}

              {hasError && (
                <div className="flex items-start space-x-2 mt-1">
                  <AlertCircle className="w-4 h-4 text-red-500 flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-red-500">{error}</p>
                </div>
              )}
            </div>
          );
        })}

        <button
          type="submit"
          className="w-full px-4 py-2 bg-black text-white text-sm font-medium rounded-md hover:bg-gray-800 transition-colors"
        >
          Submit
        </button>
      </form>
    </div>
  );
}
