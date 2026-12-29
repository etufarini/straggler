import { useRef, useState } from 'react';
import { Bird, Bot, Cat, Check, Ghost, Orbit, Sprout } from 'lucide-react';
import type { WorkspaceController } from '../../app/useWorkspace';
import type { BotProfile } from '../../domain/types';

const avatars = {
  Robot: Bot,
  Cat,
  Bird,
  Ghost,
  Orbit,
  Sprout,
  Fox: '🦊',
  Panda: '🐼',
  Owl: '🦉',
  Whale: '🐳',
  Octopus: '🐙',
  Penguin: '🐧',
  Frog: '🐸',
  Tiger: '🐯',
  Unicorn: '🦄',
  Dragon: '🐉',
  Bee: '🐝',
  Butterfly: '🦋',
  Rocket: '🚀',
  Planet: '🪐',
  Star: '⭐',
  Moon: '🌙',
  Sun: '🌞',
  Rainbow: '🌈',
  Fire: '🔥',
  Bolt: '⚡',
  Gem: '💎',
  Compass: '🧭',
  Coffee: '☕',
  Books: '📚',
};
function AvatarSymbol({ name, size }: { name: BotProfile['avatar']; size: number }) {
  const Icon = avatars[name];
  return typeof Icon === 'string' ? (
    <span aria-hidden="true" style={{ fontSize: size, lineHeight: 1 }}>
      {Icon}
    </span>
  ) : (
    <Icon size={size} aria-hidden="true" />
  );
}
const colors = {
  Theme: 'var(--ui-primary)',
  Blue: '#92c5ff',
  Mint: '#80e7c4',
  Violet: '#c4afff',
  Rose: '#ffaac4',
  Amber: '#ffcf80',
  Sky: '#91e1ff',
  Teal: '#55d0cd',
  Lime: '#b6e97a',
  Lemon: '#ffe980',
  Peach: '#ffb987',
  Coral: '#ff9284',
  Pink: '#ff9aeb',
  Lilac: '#dfa4fa',
  Lavender: '#acaaff',
  Silver: '#d1dce8',
};

export const defaultProfile: BotProfile = {
  name: 'Straggler Bot',
  avatar: 'Robot',
  color: 'Theme',
};

export function Avatar({ profile, size }: { profile: BotProfile; size: number }) {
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
      <AvatarSymbol name={profile.avatar} size={Math.round(size * 0.66)} />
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
        <button
          className="edit-avatar"
          aria-haspopup="dialog"
          aria-label="Edit assistant profile"
          title="Edit assistant profile"
          disabled={!controller.preferencesReady}
          onClick={() => {
            setDraft(profile);
            setFailed(false);
            dialog.current?.showModal();
          }}
        >
          <Avatar profile={profile} size={46} />
        </button>
        <h1>{profile.name}</h1>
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
          <div
            className="profile-preview"
            style={{
              background:
                'linear-gradient(180deg, color-mix(in srgb, ' +
                colors[draft.color] +
                ' 18%, transparent), transparent)',
            }}
          >
            <Avatar profile={draft} size={72} />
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
            <div className="avatar-options">
              {(Object.keys(avatars) as BotProfile['avatar'][]).map((name) => {
                return (
                  <button
                    type="button"
                    key={name}
                    title={name}
                    aria-label={name}
                    aria-pressed={draft.avatar === name}
                    onClick={() => setDraft({ ...draft, avatar: name })}
                  >
                    <AvatarSymbol name={name} size={22} />
                  </button>
                );
              })}
            </div>
          </fieldset>
          <fieldset disabled={saving}>
            <legend>Color</legend>
            <div className="color-options">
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
