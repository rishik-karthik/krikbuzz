import React, { useState } from 'react';
import { Bot, Mic, MicOff, Volume2, VolumeX, Send } from 'lucide-react';

const QUICK_QUESTIONS = [
  'What is the current score and run rate?',
  'Who is the top scorer?',
  'Who has the most wickets?',
  'What are the extras so far?',
];

export function AskPanel({ onAsk }) {
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState([]);
  const [listening, setListening] = useState(false);
  const [readAloud, setReadAloud] = useState(false);
  const [voiceNote, setVoiceNote] = useState(null);

  const SpeechRecognition =
    typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);

  const submitQuestion = async (qText) => {
    const q = (qText ?? question).trim();
    if (!q) return;
    setLoading(true);
    setQuestion('');
    try {
      const res = await onAsk(q);
      setHistory((prev) => [...prev, { q, a: res.answer, refused: res.refused }]);
      if (readAloud && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
        const utter = new SpeechSynthesisUtterance(res.answer);
        window.speechSynthesis.speak(utter);
      }
    } catch (err) {
      setHistory((prev) => [...prev, { q, a: err.message, refused: true }]);
    } finally {
      setLoading(false);
    }
  };

  const handleVoiceInput = () => {
    if (!SpeechRecognition) {
      setVoiceNote('Voice recognition is not supported in this browser. Please type your question.');
      return;
    }
    setVoiceNote(null);
    const recognition = new SpeechRecognition();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    setListening(true);
    recognition.onresult = (event) => {
      const transcript = event.results?.[0]?.[0]?.transcript || '';
      setListening(false);
      if (transcript) {
        setQuestion(transcript);
        submitQuestion(transcript);
      }
    };
    recognition.onerror = () => {
      setListening(false);
      setVoiceNote('Could not capture voice input. Try again or type your question.');
    };
    recognition.onend = () => setListening(false);
    recognition.start();
  };

  return (
    <div className="flex h-[460px] flex-col rounded-xl border border-slate-800 bg-slate-900/70 p-4">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-purple-400">
          <Bot className="h-4 w-4" />
          Ask the Match (Grounded AI)
        </h2>
        <button
          type="button"
          onClick={() => setReadAloud((v) => !v)}
          aria-label={readAloud ? 'Disable read answer aloud' : 'Enable read answer aloud'}
          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium ${
            readAloud
              ? 'border-purple-500/40 bg-purple-500/15 text-purple-300'
              : 'border-slate-700 bg-slate-800 text-slate-400'
          }`}
        >
          {readAloud ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
          <span>Read Aloud</span>
        </button>
      </div>

      <div className="mb-2 flex flex-wrap gap-1.5">
        {QUICK_QUESTIONS.map((q) => (
          <button
            key={q}
            type="button"
            onClick={() => submitQuestion(q)}
            className="rounded-full border border-slate-700 bg-slate-800/70 px-2.5 py-1 text-[11px] text-slate-300 hover:border-purple-500/40 hover:text-purple-200"
          >
            {q}
          </button>
        ))}
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto pr-1">
        {history.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-500">
            Ask anything about live scores, batters, bowlers, run rates, or extras. Out-of-scope questions are strictly refused.
          </div>
        ) : (
          history.map((item, idx) => (
            <div key={idx} className="space-y-1.5">
              <div className="ml-auto max-w-[85%] rounded-lg bg-purple-500/20 px-3 py-2 text-xs text-purple-100">
                {item.q}
              </div>
              <div
                className={`max-w-[90%] rounded-lg px-3 py-2 text-xs leading-relaxed ${
                  item.refused
                    ? 'border border-amber-500/30 bg-amber-500/10 text-amber-200'
                    : 'bg-slate-950/80 text-slate-200'
                }`}
              >
                {item.a}
              </div>
            </div>
          ))
        )}
      </div>

      {voiceNote && <p className="mt-1.5 text-[11px] text-amber-400">{voiceNote}</p>}
      {listening && (
        <p className="mt-1.5 animate-pulse text-[11px] font-semibold text-rose-400">
          Listening... speak your match question now
        </p>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submitQuestion();
        }}
        className="mt-3 flex gap-2"
      >
        <button
          type="button"
          onClick={handleVoiceInput}
          aria-label="Voice Ask the Match"
          className={`inline-flex items-center justify-center rounded-lg border px-3 py-2 transition ${
            listening
              ? 'border-rose-500 bg-rose-500/20 text-rose-300'
              : 'border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
        >
          {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
        </button>
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about live stats..."
          className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder-slate-500"
        />
        <button
          type="submit"
          disabled={loading}
          aria-label="Submit question"
          className="inline-flex items-center gap-1 rounded-lg bg-purple-500 px-3.5 py-2 text-sm font-semibold text-white hover:bg-purple-400 disabled:opacity-50"
        >
          <Send className="h-4 w-4" />
        </button>
      </form>
    </div>
  );
}
