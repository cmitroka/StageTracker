import { useEffect } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { api, ApiError, type CreateRoundRequest, type RoundRow, type UpdateRoundRequest } from '../api/client';
import { formatGuesstimate, parseGuesstimate } from '../lib/grid';

const schema = z
  .object({
    name: z.string().trim(),
    roundNumber: z
      .string()
      .trim()
      .refine((value) => value === '' || (/^\d+$/.test(value) && Number(value) >= 1), 'Round number must be 1 or higher.'),
    date: z.string().min(1, 'Pick a date.'),
    time: z.string().min(1, 'Pick a time.'),
    timeZone: z.string().trim(),
    durationMin: z
      .string()
      .trim()
      .refine(
        (value) => value === '' || (/^\d+$/.test(value) && Number(value) >= 5 && Number(value) <= 600),
        'Duration must be between 5 and 600 minutes.',
      ),
    videoUrl: z
      .string()
      .trim()
      .refine((value) => value === '' || /^https?:\/\/\S+$/.test(value), 'Must start with http:// or https://'),
    address: z.string().trim(),
    phone: z.string().trim(),
    prepNotes: z.string(),
    questionsToAsk: z.string(),
    people: z.array(z.object({ name: z.string().trim(), title: z.string().trim() })),
    guesstimate: z
      .string()
      .trim()
      .refine((value) => parseGuesstimate(value).ok, 'Chance to advance must be a whole number from 0 to 100.'),
  })
  .refine((value) => value.videoUrl !== '' || value.address !== '' || value.phone !== '', {
    message: 'Add a video link, a physical address or a phone number.',
    path: ['videoUrl'],
  });

type FormValues = z.infer<typeof schema>;

function defaultsFor(round?: RoundRow): FormValues {
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (!round) {
    return {
      name: '',
      roundNumber: '',
      date: '',
      time: '',
      timeZone: browserZone,
      durationMin: '30',
      videoUrl: '',
      address: '',
      phone: '',
      prepNotes: '',
      questionsToAsk: '',
      people: [],
      guesstimate: '',
    };
  }

  const at = round.scheduledAt ?? '';
  return {
    name: round.name ?? '',
    roundNumber: String(round.roundNumber),
    date: at.slice(0, 10),
    time: at.slice(11, 16),
    timeZone: round.timeZone ?? browserZone,
    durationMin: round.durationMin == null ? '' : String(round.durationMin),
    videoUrl: round.videoUrl ?? '',
    address: round.address ?? '',
    phone: round.phone ?? '',
    prepNotes: round.prepNotes ?? '',
    questionsToAsk: round.questionsToAsk ?? '',
    people: (round.people ?? []).map((person) => ({
      name: person.name,
      title: person.title ?? '',
    })),
    guesstimate: formatGuesstimate(round.guesstimate),
  };
}

const fieldClass =
  'w-full rounded-md border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-blue-fg focus:ring-1 focus:ring-blue-fg';
const labelClass = 'mb-1 block text-xs font-medium text-ink-muted';

const blank = (value: string) => (value.trim() === '' ? null : value.trim());

export function AddRoundDialog({
  opportunityId,
  round,
  onClose,
}: {
  opportunityId: number | string;
  /** When present the dialog reschedules/edits that round instead of creating one. */
  round?: RoundRow;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    control,
    setError,
    formState: { errors },
  } = useForm<FormValues>({ resolver: zodResolver(schema), defaultValues: defaultsFor(round) });
  const people = useFieldArray({ control, name: 'people' });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['rounds'] });
    void queryClient.invalidateQueries({ queryKey: ['opportunity'] });
    void queryClient.invalidateQueries({ queryKey: ['opportunities'] });
    void queryClient.invalidateQueries({ queryKey: ['events'] });
    void queryClient.invalidateQueries({ queryKey: ['timeline'] });
  };

  const save = useMutation({
    mutationFn: (values: FormValues) => {
      const scheduledAt = `${values.date}T${values.time}`;
      const durationMin = values.durationMin === '' ? null : Number(values.durationMin);
      const peopleList = values.people
        .filter((person) => person.name !== '')
        .map((person) => ({ name: person.name, title: blank(person.title) }));

      if (round) {
        const body: UpdateRoundRequest = {
          name: blank(values.name),
          scheduledAt,
          timeZone: blank(values.timeZone),
          durationMin,
          videoUrl: blank(values.videoUrl),
          address: blank(values.address),
          phone: blank(values.phone),
          prepNotes: blank(values.prepNotes),
          questionsToAsk: blank(values.questionsToAsk),
          // Debrief fields are edited on the card itself, not here.
          wentWell: null,
          improve: null,
          notes: null,
          rating: null,
          guesstimate: null,
        };
        const parsed = parseGuesstimate(values.guesstimate);
        const original = formatGuesstimate(round.guesstimate);
        if (parsed.ok && values.guesstimate.trim() !== original) {
          if (parsed.value === null) body.clearGuesstimate = true;
          else body.guesstimate = parsed.value;
        }
        return api.updateRound(round.id, body);
      }

      const parsedCreate = parseGuesstimate(values.guesstimate);
      const body: CreateRoundRequest = {
        name: blank(values.name),
        roundNumber: values.roundNumber === '' ? null : Number(values.roundNumber),
        scheduledAt,
        timeZone: blank(values.timeZone),
        durationMin,
        videoUrl: blank(values.videoUrl),
        address: blank(values.address),
        phone: blank(values.phone),
        prepNotes: blank(values.prepNotes),
        questionsToAsk: blank(values.questionsToAsk),
        people: peopleList,
        guesstimate: parsedCreate.ok ? parsedCreate.value : null,
      };
      return api.createRound(opportunityId, body);
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (error) => {
      if (error instanceof ApiError) {
        for (const [field, messages] of Object.entries(error.fieldErrors)) {
          const key = (field === 'scheduledAt' ? 'date' : field) as keyof FormValues;
          if (key in defaultsFor()) setError(key, { message: messages[0] });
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
      className="fixed inset-0 z-50 flex items-start justify-center bg-ink/30 p-4 pt-12"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-base font-semibold">{round ? 'Edit round' : 'Add Next Up'}</h2>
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
          onSubmit={handleSubmit((values) => save.mutate(values))}
          noValidate
        >
          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2">
              <label className={labelClass} htmlFor="round-name">
                Round name
              </label>
              <input
                id="round-name"
                placeholder="Hiring manager"
                className={fieldClass}
                {...register('name')}
              />
            </div>

            {!round && (
              <div>
                <label className={labelClass} htmlFor="round-number">
                  Round number
                </label>
                <input
                  id="round-number"
                  placeholder="Auto"
                  className={fieldClass}
                  {...register('roundNumber')}
                />
                {errors.roundNumber && (
                  <p className="mt-1 text-xs text-red-fg">{errors.roundNumber.message}</p>
                )}
              </div>
            )}

            <div className={round ? 'col-span-2' : ''}>
              <label className={labelClass} htmlFor="round-duration">
                Duration (min)
              </label>
              <input
                id="round-duration"
                placeholder="30"
                className={fieldClass}
                {...register('durationMin')}
              />
              {errors.durationMin && (
                <p className="mt-1 text-xs text-red-fg">{errors.durationMin.message}</p>
              )}
            </div>

            <div>
              <label className={labelClass} htmlFor="round-date">
                Date *
              </label>
              <input id="round-date" type="date" className={fieldClass} {...register('date')} />
              {errors.date && <p className="mt-1 text-xs text-red-fg">{errors.date.message}</p>}
            </div>

            <div>
              <label className={labelClass} htmlFor="round-time">
                Time *
              </label>
              <input id="round-time" type="time" className={fieldClass} {...register('time')} />
              {errors.time && <p className="mt-1 text-xs text-red-fg">{errors.time.message}</p>}
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="round-timezone">
                Time zone
              </label>
              <input
                id="round-timezone"
                placeholder="America/New_York"
                className={fieldClass}
                {...register('timeZone')}
              />
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="round-video">
                Video link
              </label>
              <input
                id="round-video"
                placeholder="https://meet.google.com/…"
                className={fieldClass}
                {...register('videoUrl')}
              />
              {errors.videoUrl && (
                <p className="mt-1 text-xs text-red-fg">{errors.videoUrl.message}</p>
              )}
            </div>

            <div>
              <label className={labelClass} htmlFor="round-address">
                Address
              </label>
              <input
                id="round-address"
                placeholder="123 Main St"
                className={fieldClass}
                {...register('address')}
              />
            </div>

            <div>
              <label className={labelClass} htmlFor="round-phone">
                Phone
              </label>
              <input id="round-phone" placeholder="+1 555 0100" className={fieldClass} {...register('phone')} />
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="round-guesstimate">
                Chance to advance
              </label>
              <input
                id="round-guesstimate"
                inputMode="numeric"
                placeholder="0-100, or leave blank"
                className={fieldClass}
                {...register('guesstimate')}
              />
              {errors.guesstimate && (
                <p className="mt-1 text-xs text-red-fg">{errors.guesstimate.message}</p>
              )}
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="round-prep">
                Prep notes
              </label>
              <textarea id="round-prep" rows={2} className={fieldClass} {...register('prepNotes')} />
            </div>

            <div className="col-span-2">
              <label className={labelClass} htmlFor="round-questions">
                Questions to ask
              </label>
              <textarea
                id="round-questions"
                rows={2}
                className={fieldClass}
                {...register('questionsToAsk')}
              />
            </div>
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <span className={labelClass + ' mb-0'}>People</span>
              <button
                type="button"
                onClick={() => people.append({ name: '', title: '' })}
                className="rounded-md border border-line px-2 py-0.5 text-xs text-ink-muted hover:bg-surface"
              >
                + Add person
              </button>
            </div>
            {people.fields.length === 0 && (
              <p className="text-xs text-ink-muted">No one added yet.</p>
            )}
            <div className="space-y-2">
              {people.fields.map((person, index) => (
                <div key={person.id} className="flex gap-2">
                  <input
                    aria-label="Person name"
                    placeholder="Name"
                    className={fieldClass}
                    {...register(`people.${index}.name`)}
                  />
                  <input
                    aria-label="Person title"
                    placeholder="Title"
                    className={fieldClass}
                    {...register(`people.${index}.title`)}
                  />
                  <button
                    type="button"
                    aria-label="Remove person"
                    onClick={() => people.remove(index)}
                    className="rounded-md px-2 text-sm text-ink-muted hover:bg-surface"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          </div>

          {save.isError && !(save.error instanceof ApiError) && (
            <p className="text-sm text-red-fg">Could not save the round. Please try again.</p>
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
              disabled={save.isPending}
              className="rounded-md bg-blue-fg px-4 py-2 text-sm font-medium text-white hover:opacity-90 disabled:opacity-50"
            >
              {save.isPending ? 'Saving…' : round ? 'Save changes' : 'Add Next Up'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
