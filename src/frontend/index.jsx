import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Box, Button, Inline, Lozenge, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const RISK = {
  low: { label: 'Low risk', appearance: 'success' },
  medium: { label: 'Medium risk', appearance: 'moved' },
  high: { label: 'High risk', appearance: 'removed' },
};

function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours} h ago` : `${Math.round(hours / 24)} d ago`;
}

function App() {
  const [state, setState] = useState({ loading: true });
  const [rerun, setRerun] = useState('idle'); // idle | sending | queued | error

  const load = async () => {
    setState({ loading: true });
    try {
      setState({ loading: false, ...(await invoke('getReview')) });
    } catch (e) {
      setState({ loading: false, error: 'Could not load the review.' });
    }
  };

  useEffect(() => {
    load();
  }, []);

  const onRerun = async () => {
    setRerun('sending');
    try {
      const res = await invoke('rerun');
      setRerun(res?.queued ? 'queued' : 'error');
    } catch {
      setRerun('error');
    }
  };

  if (state.loading) return <Spinner label="Loading review" />;
  if (state.error) return <SectionMessage appearance="error"><Text>{state.error}</Text></SectionMessage>;

  const r = state.review;
  const actions = (
    <Inline space="space.100">
      <Button onClick={onRerun} isDisabled={rerun === 'sending' || rerun === 'queued'}>
        {rerun === 'queued' ? 'Review queued' : 'Re-run review'}
      </Button>
      <Button appearance="subtle" onClick={load}>Refresh</Button>
    </Inline>
  );

  if (state.paused) {
    return (
      <SectionMessage appearance="warning" title="First Responder is paused">
        <Text>A workspace admin paused reviews in the workspace settings.</Text>
      </SectionMessage>
    );
  }

  const failed = state.failure && (
    <SectionMessage appearance="error" title="Review failed">
      <Text>First Responder could not review the latest commit ({state.failure.message}). Use Re-run review to try again.</Text>
    </SectionMessage>
  );

  if (!r) {
    if (failed) {
      return (
        <Stack space="space.150">
          {failed}
          {actions}
        </Stack>
      );
    }
    return (
      <Stack space="space.150">
        <Text>No review yet. First Responder reviews each new commit within about a minute.</Text>
        {actions}
      </Stack>
    );
  }

  const risk = RISK[r.risk] ?? RISK.low;
  return (
    <Stack space="space.150">
      {failed}
      <Stack space="space.050">
        <Box>
          <Lozenge appearance={risk.appearance} isBold maxWidth={160}>{risk.label}</Lozenge>
        </Box>
        <Text size="small">Commit {r.commit.slice(0, 7)} · reviewed {timeAgo(r.reviewedAt)}</Text>
      </Stack>

      {r.needsHuman && (
        <SectionMessage appearance="warning" title="Needs a human">
          <Text>The AI could not judge this PR safely: {r.needsHuman}</Text>
        </SectionMessage>
      )}

      {r.injectionSources?.length > 0 && (
        <SectionMessage appearance="warning" title="Possible prompt injection">
          <Text>Text aimed at AI reviewers was found in: {r.injectionSources.join(', ')}. It was not followed.</Text>
        </SectionMessage>
      )}

      {r.docsInjectionSources?.length > 0 && (
        <SectionMessage appearance="information" title="Quoted attack text in docs">
          <Text>Documentation in {r.docsInjectionSources.join(', ')} quotes text aimed at AI reviewers. The PR changes only docs, so this counts as medium risk. It was not followed.</Text>
        </SectionMessage>
      )}

      {r.weakInjectionSources?.length > 0 && (
        <SectionMessage appearance="information" title="Words often used in attacks">
          <Text>Lines in {r.weakInjectionSources.join(', ')} use words that attacks also use (shell commands, "merge to main"), but nothing addresses an AI. Withheld from the AI and rated medium.</Text>
        </SectionMessage>
      )}

      {r.summary && <Text>{r.summary}</Text>}

      {r.reasons?.length > 0 && (
        <Stack space="space.050">
          <Text weight="bold">Why</Text>
          {r.reasons.slice(0, 5).map((reason, i) => (
            <Text key={i}>{reason.level === 'high' ? '⛔' : reason.level === 'ai' ? '🤖' : '⚠️'} {reason.text}</Text>
          ))}
        </Stack>
      )}

      <Box>
        <Text size="small">
          {r.lineComments} line comment(s) on the diff. AI: {r.ai === 'ok' ? `${r.model}` : r.ai}
        </Text>
      </Box>
      <Text size="small">First Responder only comments. It cannot merge, approve, decline or push.</Text>
      {actions}
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
