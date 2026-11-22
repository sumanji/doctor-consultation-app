import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Room, RoomEvent, Track } from 'livekit-client'

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:8000'

type User = { id: number; name: string; email: string; role: 'doctor' | 'patient' }
type Appointment = { id: number; doctor_id: number; patient_id: number; doctor_name: string; patient_name: string; scheduled_at: string; status: string }
type JoinDetails = { server_url: string; token: string }

async function api<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...options.headers },
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.detail || 'Request failed')
  return body as T
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (token: string, user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<'doctor' | 'patient'>('patient')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const path = mode === 'login' ? '/auth/login' : '/auth/register'
      const payload = mode === 'login' ? { email, password } : { name, email, password, role }
      const response = await fetch(`${API_URL}${path}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.detail || 'Authentication failed')
      onAuthenticated(body.access_token, body.user)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Authentication failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-shell"><section className="auth-card">
      <div className="brand-mark">HC</div><p className="eyebrow">Secure telehealth</p>
      <h1>{mode === 'login' ? 'Welcome back' : 'Create account'}</h1>
      <p className="muted">Audio and video consultations in one simple workspace.</p>
      <form onSubmit={submit}>
        {mode === 'register' && <label>Full name<input value={name} onChange={(e) => setName(e.target.value)} required /></label>}
        <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
        <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={8} required /></label>
        {mode === 'register' && <label>Account type<select value={role} onChange={(e) => setRole(e.target.value as 'doctor' | 'patient')}><option value="patient">Patient</option><option value="doctor">Doctor</option></select></label>}
        {error && <div className="alert">{error}</div>}
        <button className="primary" type="submit" disabled={busy}>{busy ? 'Please wait...' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form>
      <button className="link-button" type="button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError('') }}>{mode === 'login' ? 'New here? Create an account' : 'Already registered? Sign in'}</button>
    </section></main>
  )
}

function RoomView({ details, onLeave }: { details: JoinDetails; onLeave: () => void }) {
  const localVideoRef = useRef<HTMLDivElement>(null)
  const remoteVideoRef = useRef<HTMLDivElement>(null)
  const remoteAudioRef = useRef<HTMLDivElement>(null)
  const roomRef = useRef<Room | null>(null)
  const [connected, setConnected] = useState(false)
  const [participantCount, setParticipantCount] = useState(0)
  const [cameraEnabled, setCameraEnabled] = useState(true)
  const [microphoneEnabled, setMicrophoneEnabled] = useState(true)
  const [error, setError] = useState('')
  const [audioPlaybackAllowed, setAudioPlaybackAllowed] = useState(true)

  useEffect(() => {
    if (!details.server_url) {
      setError('LIVEKIT_URL is not configured on the backend.')
      return
    }

    const room = new Room({ adaptiveStream: true, dynacast: true })
    roomRef.current = room

    function attachRemoteTrack(track: Track) {
      if (track.kind === Track.Kind.Video && remoteVideoRef.current) {
        remoteVideoRef.current.replaceChildren(track.attach())
      }

      if (track.kind === Track.Kind.Audio && remoteAudioRef.current) {
        const audioElement = track.attach() as HTMLMediaElement
        audioElement.volume = 1
        audioElement.setAttribute('autoplay', 'true')
        remoteAudioRef.current.replaceChildren(audioElement)
      }
    }

    function attachLocalTrack(track: Track) {
      if (track.kind !== Track.Kind.Video || !localVideoRef.current) return
      localVideoRef.current.replaceChildren(track.attach())
    }

    room.on(RoomEvent.TrackSubscribed, attachRemoteTrack)
    room.on(RoomEvent.TrackUnsubscribed, (track) => {
      track.detach().forEach((element) => element.remove())
      if (track.kind === Track.Kind.Audio) remoteAudioRef.current?.replaceChildren()
    })
    room.on(RoomEvent.AudioPlaybackStatusChanged, (allowed) => {
      setAudioPlaybackAllowed(allowed)
    })
    room.on(RoomEvent.LocalTrackPublished, (publication) => {
      if (publication.track) attachLocalTrack(publication.track)
    })
    room.on(RoomEvent.ParticipantConnected, () => setParticipantCount(room.remoteParticipants.size))
    room.on(RoomEvent.ParticipantDisconnected, () => {
      setParticipantCount(room.remoteParticipants.size)
      remoteVideoRef.current?.replaceChildren()
    })
    room.on(RoomEvent.Disconnected, (reason) => {
      setConnected(false)
      if (reason) setError(`Call disconnected: ${String(reason)}`)
    })

    void room.connect(details.server_url, details.token).then(async () => {
      setConnected(true)
      setParticipantCount(room.remoteParticipants.size)

      try {
        await room.startAudio()
        setAudioPlaybackAllowed(room.canPlaybackAudio)
      } catch {
        setAudioPlaybackAllowed(false)
      }

      try {
        await room.localParticipant.setCameraEnabled(true)
      } catch (issue) {
        setCameraEnabled(false)
        setError(issue instanceof Error ? `Camera permission error: ${issue.message}` : 'Unable to access camera')
      }

      try {
        await room.localParticipant.setMicrophoneEnabled(true)
        setMicrophoneEnabled(true)
      } catch (issue) {
        setMicrophoneEnabled(false)
        setError(issue instanceof Error ? `Microphone permission error: ${issue.message}` : 'Unable to access microphone')
      }

      for (const publication of room.localParticipant.trackPublications.values()) {
        if (publication.track) attachLocalTrack(publication.track)
      }
      for (const participant of room.remoteParticipants.values()) {
        for (const publication of participant.trackPublications.values()) {
          if (publication.track) attachRemoteTrack(publication.track)
        }
      }
    }).catch((issue) => {
      setError(issue instanceof Error ? issue.message : 'Unable to join the call')
    })

    return () => {
      void room.disconnect()
      roomRef.current = null
    }
  }, [details])

  async function toggleCamera() {
    const next = !cameraEnabled
    try {
      await roomRef.current?.localParticipant.setCameraEnabled(next)
      setCameraEnabled(next)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Unable to change camera')
    }
  }

  async function toggleMicrophone() {
    const next = !microphoneEnabled
    try {
      await roomRef.current?.localParticipant.setMicrophoneEnabled(next)
      setMicrophoneEnabled(next)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Unable to change microphone')
    }
  }

  async function enableAudio() {
    try {
      await roomRef.current?.startAudio()
      setAudioPlaybackAllowed(true)
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Unable to enable audio playback')
    }
  }

  function leave() {
    void roomRef.current?.disconnect()
    onLeave()
  }

  return (
    <main className="room-shell"><header className="room-header"><div><p className="eyebrow">Online consultation</p><h2>{connected ? 'Connected' : 'Connecting...'}</h2></div><button className="danger" type="button" onClick={leave}>Leave call</button></header>
      {error && <div className="room-error">{error}</div>}
      <div ref={remoteAudioRef} className="remote-audio" />
      <div className="video-stage">
        <div className="video-tile local"><span className="tile-label">You</span><div ref={localVideoRef} className="video-container" /></div>
        <div className="video-tile remote"><span className="tile-label">Other participant</span><div ref={remoteVideoRef} className="video-container" /><div className="participant-status">{participantCount ? 'Participant connected' : 'Waiting for participant...'}</div></div>
      </div>
      <div className="call-controls"><button className={!microphoneEnabled ? 'control off' : 'control'} type="button" onClick={toggleMicrophone}>{microphoneEnabled ? 'Mute' : 'Unmute'}</button><button className={!cameraEnabled ? 'control off' : 'control'} type="button" onClick={toggleCamera}>{cameraEnabled ? 'Turn camera off' : 'Turn camera on'}</button></div>
      {!audioPlaybackAllowed && <div className="enable-audio"><button className="primary" type="button" onClick={enableAudio}>Enable Audio</button><p className="muted">Audio playback is blocked. Please enable it to hear the other participant.</p></div>}
    </main>
  )
}

function Dashboard({ token, user, onLogout }: { token: string; user: User; onLogout: () => void }) {
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [patients, setPatients] = useState<User[]>([])
  const [patientId, setPatientId] = useState('')
  const [scheduledAt, setScheduledAt] = useState('')
  const [joinDetails, setJoinDetails] = useState<JoinDetails | null>(null)
  const [error, setError] = useState('')

  async function loadAppointments() {
    try { setAppointments(await api<Appointment[]>('/appointments', token)) } catch (issue) { setError(issue instanceof Error ? issue.message : 'Unable to load appointments') }
  }

  useEffect(() => {
    void loadAppointments()
    if (user.role === 'doctor') void api<User[]>('/users?role=patient', token).then(setPatients).catch(() => setPatients([]))
  }, [token, user.role])

  async function createAppointment(event: FormEvent) {
    event.preventDefault(); setError('')
    try {
      await api('/appointments', token, { method: 'POST', body: JSON.stringify({ doctor_id: user.id, patient_id: Number(patientId), scheduled_at: scheduledAt }) })
      setPatientId(''); setScheduledAt(''); await loadAppointments()
    } catch (issue) { setError(issue instanceof Error ? issue.message : 'Unable to create appointment') }
  }

  async function joinAppointment(id: number) {
    setError('')
    try { setJoinDetails(await api<JoinDetails>(`/appointments/${id}/join`, token, { method: 'POST' })) } catch (issue) { setError(issue instanceof Error ? issue.message : 'Unable to join appointment') }
  }

  async function completeAppointment(id: number) {
    await api(`/appointments/${id}/complete`, token, { method: 'POST' }); await loadAppointments()
  }

  if (joinDetails) return <RoomView details={joinDetails} onLeave={() => setJoinDetails(null)} />

  return (
    <main className="dashboard"><header className="topbar"><div><p className="eyebrow">Health consultation</p><h1>Good {new Date().getHours() < 12 ? 'morning' : 'day'}, {user.name}</h1></div><button className="secondary" type="button" onClick={onLogout}>Sign out</button></header>
      {error && <div className="alert page-alert">{error}</div>}
      {user.role === 'doctor' && <section className="panel"><div><p className="eyebrow">New appointment</p><h2>Schedule a consultation</h2></div><form className="appointment-form" onSubmit={createAppointment}><select value={patientId} onChange={(e) => setPatientId(e.target.value)} required><option value="">Select patient</option>{patients.map((patient) => <option key={patient.id} value={patient.id}>{patient.name}</option>)}</select><input type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} required /><button className="primary" type="submit">Create</button></form></section>}
      <section><div className="section-heading"><h2>Appointments</h2><span>{appointments.length} total</span></div><div className="appointment-list">{appointments.length === 0 && <div className="empty">No appointments yet.</div>}{appointments.map((appointment) => <article className="appointment-card" key={appointment.id}><div className="appointment-icon">{user.role === 'doctor' ? appointment.patient_name.charAt(0) : appointment.doctor_name.charAt(0)}</div><div className="appointment-details"><h3>{user.role === 'doctor' ? appointment.patient_name : `Dr. ${appointment.doctor_name}`}</h3><p>{new Date(appointment.scheduled_at).toLocaleString()}</p></div><span className={`status ${appointment.status}`}>{appointment.status}</span><button className="join" type="button" onClick={() => void joinAppointment(appointment.id)}>Join call</button>{appointment.status !== 'completed' && <button className="complete" type="button" onClick={() => void completeAppointment(appointment.id)}>Complete</button>}</article>)}</div></section>
    </main>
  )
}

export default function App() {
  const [token, setToken] = useState(() => localStorage.getItem('consultation_token') || '')
  const [user, setUser] = useState<User | null>(() => { const saved = localStorage.getItem('consultation_user'); return saved ? JSON.parse(saved) : null })
  function authenticated(nextToken: string, nextUser: User) { localStorage.setItem('consultation_token', nextToken); localStorage.setItem('consultation_user', JSON.stringify(nextUser)); setToken(nextToken); setUser(nextUser) }
  function logout() { localStorage.removeItem('consultation_token'); localStorage.removeItem('consultation_user'); setToken(''); setUser(null) }
  return token && user ? <Dashboard token={token} user={user} onLogout={logout} /> : <AuthScreen onAuthenticated={authenticated} />
}
