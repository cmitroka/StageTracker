import { useEffect } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, ApiError, type CreateOpportunityRequest } from '../api/client';

const schema = z.object({
  company: z.string().trim().min(1, 'Company is required.'),
  jobTitle: z.string().trim().min(1, 'Job is required.'),
  workMode: z.enum(['', 'remote', 'hybrid', 'onsite']),
  priority: z.enum(['A', 'B', 'C']),
  payValue: z.string().trim(),
  payLabel: z.enum(['', 'posted', 'ask', 'offer']),
  nextStepText: z.string().trim(),
  nextStepDate: z.string(),
  initialContactDate: z.string(),
  jobUrl: z
    .string()
    .trim()
    .refine((value) => value === '' || /^https?:\/\/\S+$/.test(value), 'Must start with http:// or https://'),
});

type FormValues = z.infer<typeof schema>;

const defaults: FormValues = {
  company: '',
  jobTitle: '',
  workMode: '',
  priority: 'B',
  payValue: '',
  payLabel: '',
  nextStepText: '',
  nextStepDate: '',
  initialContactDate: '',
  jobUrl: '',
};

const fieldClass =
  'w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';
const labelClass = 'mb-1 block text-xs font-medium text-ink-muted';

function toRequest(values: FormValues): CreateOpportunityRequest {
  const blank = (value: string) => (value === '' ? null : value);

  return {
    company: values.company,
    jobTitle: values.jobTitle,
    workMode: blank(values.workMode) as CreateOpportunityRequest['workMode'],
    priority: values.priority,
    payValue: blank(values.payValue),
    payLabel: blank(values.payLabel) as CreateOpportunityRequest['payLabel'],
    nextStepText: blank(values.nextStepText),
    nextStepDate: blank(values.nextStepDate),
    initialContactDate: blank(values.initialContactDate),
    jobUrl: blank(values.jobUrl),
  };
}

export function AddOpportunityDialog({ onClose }: { onClose: () => void }) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaults });

  const create = useMutation({
    mutationFn: api.createOpportunity,
    onSuccess: () => {
      // Close the modal after successfully creating the opportunity
      void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        for (const [field, messages] of Object.entries(error.fieldErrors)) {
          const key = field as keyof FormValues;
          if (key in defaults) setError(key, { message: messages[0] });
        }
      }
    },
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 p-4 pt-16"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">Add opportunity</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-md px-2 py-1 text-sm text-ink-muted hover:bg-surface"
          >
            ✕
          </button>
        </div>

        <form
          className="space-y-4"
          onSubmit={handleSubmit((values) => create.mutate(toRequest(values)))}
          noValidate
        >
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className={labelClass} htmlFor="company">
                Company *
              </label>
              <input id="company" className={fieldClass} {...register('company')} />
              {errors.company && <p className="mt-1 text-xs text-red-fg">{errors.company.message}</p>}
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="jobTitle">
                Job *
              </label>
              <input id="jobTitle" className={fieldClass} {...register('jobTitle')} />
              {errors.jobTitle && <p className="mt-1 text-xs text-red-fg">{errors.jobTitle.message}</p>}
            </div>

            <div>
              <label className={labelClass} htmlFor="workMode">
                Work mode
              </label>
              <select id="workMode" className={fieldClass} {...register('workMode')}>
                <option value="">—</option>
                <option value="remote">Remote</option>
                <option value="hybrid">Hybrid</option>
                <option value="onsite">On-site</option>
              </select>
            </div>

            <div>
              <label className={labelClass} htmlFor="priority">
                Priority
              </label>
              <select id="priority" className={fieldClass} {...register('priority')}>
                <option value="A">A</option>
                <option value="B">B</option>
                <option value="C">C</option>
              </select>
            </div>

            <div>
              <label className={labelClass} htmlFor="payValue">
                Pay
              </label>
              <input id="payValue" placeholder="$165k" className={fieldClass} {...register('payValue')} />
            </div>

            <div>
              <label className={labelClass} htmlFor="payLabel">
                Pay label
              </label>
              <select id="payLabel" className={fieldClass} {...register('payLabel')}>
                <option value="">—</option>
                <option value="posted">Posted</option>
                <option value="ask">My ask</option>
                <option value="offer">Offer</option>
              </select>
            </div>

            <div>
              <label className={labelClass} htmlFor="nextStepText">
                Next step
              </label>
              <input
                id="nextStepText"
                placeholder="Scheduling round 3"
                className={fieldClass}
                {...register('nextStepText')}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="nextStepDate">
                Next step date
              </label>
              <input id="nextStepDate" type="date" className={fieldClass} {...register('nextStepDate')} />
            </div>

            <div>
              <label className={labelClass} htmlFor="initialContactDate">
                Initial contact date
              </label>
              <input
                id="initialContactDate"
                type="date"
                className={fieldClass}
                {...register('initialContactDate')}
              />
              {errors.initialContactDate && (
                <p className="mt-1 text-xs text-red-fg">{errors.initialContactDate.message}</p>
              )}
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="jobUrl">
                Posting URL
              </label>
              <input
                id="jobUrl"
                placeholder="https://"
                className={fieldClass}
                {...register('jobUrl')}
              />
              {errors.jobUrl && <p className="mt-1 text-xs text-red-fg">{errors.jobUrl.message}</p>}
            </div>
          </div>

          {create.isError && !(create.error instanceof ApiError) && (
            <p className="text-sm text-red-fg">Could not save the opportunity. Please try again.</p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-line px-4 py-2 text-sm text-ink-muted hover:bg-surface"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={create.isPending}
              className="rounded-md bg-blue-fg px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {create.isPending ? 'Adding…' : 'Add opportunity'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
