import { useRef, useState } from 'react';
import { Bird, Bot, Cat, Check, Ghost, Orbit, Pencil, Sprout } from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import type { BotProfile } from '../../domain/types';

const avatars = { Robot: Bot, Cat, Bird, Ghost, Orbit, Sprout };
const colors = {
  Theme: 'var(--ui-primary)',
  Blue: '#92c5ff',
  Mint: '#80e7c4',
  Violet: '#c4afff',
  Rose: '#ffaac4',
  Amber: '#ffcf80',
};

export const defaultProfile: BotProfile = {
  name: 'Straggler Bot',
  avatar: 'Robot',
  color: 'Theme',
};

export function Avatar({ profile, size }: { profile: BotProfile; size: number }) {
  const Icon = avatars[profile.avatar];
  return (
    <span
      aria-hidden="true"
      className="assistant-avatar"
      style={{
        backgroundColor: colors[profile.color],
        color: profile.color === 'Theme' ? 'var(--ui-on-primary)' : '#122139',
        width: size,
        height: size,
      }}
    >
      <Icon size={Math.round(size * 0.66)} />
    </span>
  );
}

export function AssistantProfile({ controller }: { controller: WorkspaceController }) {
  const profile = controller.preferences.botProfile ?? defaultProfile;
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState(profile);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save() {
    const next = { ...draft, name: draft.name.trim() };
    if (!next.name || saving) return;
    setSaving(true);
    try {
      await controller.savePreferences({
        botProfile:
          next.name === defaultProfile.name &&
          next.avatar === defaultProfile.avatar &&
          next.color === defaultProfile.color
            ? null
            : next,
      });
      dialog.current?.close();
    } catch {
      setFailed(true);
    } finally {
      setSaving(false);
    }
  }
  return (
    <div>
      <div className="assistant-heading">
        <Avatar profile={profile} size={42} />
        <h1>{profile.name}</h1>
        <button
          aria-label="Edit assistant profile"
          title="Edit assistant profile"
          disabled={!controller.preferencesReady}
          onClick={() => {
            setDraft(profile);
            setFailed(false);
            dialog.current?.showModal();
          }}
        >
          <Pencil size={16} />
        </button>
      </div>
      <p>Analyze files and review the findings together. Private, on this computer.</p>
      <dialog
        ref={dialog}
        aria-label="Assistant profile"
        className="assistant-profile"
        onCancel={(e) => {
          if (saving) e.preventDefault();
        }}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <div className="assistant-heading">
            <Avatar profile={draft} size={52} />
            <strong>{draft.name.trim() || defaultProfile.name}</strong>
          </div>
          <label>
            Assistant name
            <input
              maxLength={40}
              disabled={saving}
              required
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <fieldset disabled={saving}>
            <legend>Avatar</legend>
            <div className="bot-tools">
              {(Object.keys(avatars) as BotProfile['avatar'][]).map((name) => {
                const Icon = avatars[name];
                return (
                  <button
                    type="button"
                    key={name}
                    title={name}
                    aria-label={name}
                    aria-pressed={draft.avatar === name}
                    onClick={() => setDraft({ ...draft, avatar: name })}
                  >
                    <Icon size={22} />
                  </button>
                );
              })}
            </div>
          </fieldset>
          <fieldset disabled={saving}>
            <legend>Color</legend>
            <div className="bot-tools">
              {(Object.keys(colors) as BotProfile['color'][]).map((color) => (
                <button
                  type="button"
                  key={color}
                  title={color}
                  aria-label={color}
                  aria-pressed={draft.color === color}
                  onClick={() => setDraft({ ...draft, color })}
                >
                  <span
                    className="assistant-avatar"
                    style={{
                      backgroundColor: colors[color],
                      color: color === 'Theme' ? 'var(--ui-on-primary)' : '#122139',
                    }}
                  >
                    {draft.color === color && <Check size={16} />}
                  </span>
                </button>
              ))}
            </div>
          </fieldset>
          {failed && (
            <p role="alert">Couldn’t save the profile. Check desktop preferences and try again.</p>
          )}
          <div className="bot-tools">
            <button type="button" disabled={saving} onClick={() => setDraft(defaultProfile)}>
              Reset to default
            </button>
            <button type="button" disabled={saving} onClick={() => dialog.current?.close()}>
              Cancel
            </button>
            <button className="primary-button" disabled={saving || !draft.name.trim()}>
              Save profile
            </button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
