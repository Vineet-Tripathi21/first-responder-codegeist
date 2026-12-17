import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  Heading,
  Inline,
  Label,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Text,
  TextArea,
  Textfield,
  Toggle,
} from '@forge/react';
import { invoke } from '@forge/bridge';

function App() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [usedToday, setUsedToday] = useState(0);
  const [blockOptions, setBlockOptions] = useState({});
  const [modelOptions, setModelOptions] = useState({});
  const [status, setStatus] = useState('idle'); // idle | saving | saved | error

  useEffect(() => {
    invoke('getSettings')
      .then((res) => {
        if (res?.error) return setError(res.error);
        setForm({ ...res.settings, ignoreText: res.settings.ignorePaths.join('\n') });
        setUsedToday(res.usedToday);
        setBlockOptions(res.blockOptions);
        setModelOptions(res.modelOptions ?? {});
      })
      .catch(() => setError('Could not load the settings.'))
      .finally(() => setLoading(false));
  }, []);

  const set = (patch) => {
    setForm((f) => ({ ...f, ...patch }));
    setStatus('idle');
  };

  const save = async (next = form) => {
    setStatus('saving');
    try {
      const res = await invoke('saveSettings', { settings: { ...next, ignorePaths: next.ignoreText } });
      if (res?.error) throw new Error(res.error);
      setForm({ ...res.settings, ignoreText: res.settings.ignorePaths.join('\n') });
      setStatus('saved');
    } catch {
      setStatus('error');
    }
  };

  if (loading) return <Spinner label="Loading settings" />;
  if (error) return <SectionMessage appearance="error"><Text>{error}</Text></SectionMessage>;

  const options = Object.entries(blockOptions).map(([value, label]) => ({ value, label }));
  const models = Object.entries(modelOptions).map(([value, label]) => ({ value, label }));

  return (
    <Stack space="space.300">
      <Text>
        First Responder gives every pull request a first-pass review: rule checks, a prompt-injection scan and an AI
        review, posted as comments. It never merges, approves, declines or pushes.
      </Text>

      <Stack space="space.100">
        <Heading as="h3">Pause</Heading>
        {form.paused ? (
          <SectionMessage appearance="warning" title="First Responder is paused">
            <Text>No reviews run, and the merge check passes without checking anything.</Text>
          </SectionMessage>
        ) : (
          <Text>
            Stops all reviews in this workspace at once, including any review already running: it posts nothing more,
            even after you resume. Use it if First Responder misbehaves.
          </Text>
        )}
        <Box>
          <Button
            appearance={form.paused ? 'primary' : 'danger'}
            onClick={() => {
              const next = { ...form, paused: !form.paused };
              setForm(next);
              save(next);
            }}
          >
            {form.paused ? 'Resume First Responder' : 'Pause First Responder'}
          </Button>
        </Box>
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">Merge check</Heading>
        <Text>
          The "First Responder risk check" can block merging. It only blocks if you enable custom merge checks and mark
          it Required in these workspace settings.
        </Text>
        <Label labelFor="blockOn">Block merging on</Label>
        <Select
          inputId="blockOn"
          options={options}
          value={options.find((o) => o.value === form.blockOn)}
          onChange={(o) => set({ blockOn: o.value })}
        />
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">AI review</Heading>
        <Inline space="space.100" alignBlock="center">
          <Toggle id="aiEnabled" isChecked={form.aiEnabled} onChange={() => set({ aiEnabled: !form.aiEnabled })} />
          <Label labelFor="aiEnabled">Use AI review (Forge LLMs). Rule checks always run.</Label>
        </Inline>
        <Label labelFor="aiModel">Model</Label>
        <Select
          inputId="aiModel"
          options={models}
          value={models.find((o) => o.value === form.aiModel)}
          onChange={(o) => set({ aiModel: o.value })}
        />
        <Label labelFor="daily">AI reviews per day</Label>
        <Textfield
          id="daily"
          type="number"
          value={String(form.dailyAiReviews)}
          onChange={(e) => set({ dailyAiReviews: e.target.value })}
        />
        <Text size="small">Used today: {usedToday}. AI usage is billed to the app owner's Forge account.</Text>
      </Stack>

      <Stack space="space.100">
        <Heading as="h3">Ignored paths</Heading>
        <Label labelFor="ignore">One pattern per line, for example docs/** or *.lock</Label>
        <TextArea id="ignore" value={form.ignoreText} onChange={(e) => set({ ignoreText: e.target.value })} />
      </Stack>

      <Inline space="space.100" alignBlock="center">
        <Button appearance="primary" onClick={() => save()} isDisabled={status === 'saving'}>
          Save settings
        </Button>
        {status === 'saved' && <Text>Saved.</Text>}
        {status === 'error' && <Text>Could not save. Try again.</Text>}
      </Inline>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
