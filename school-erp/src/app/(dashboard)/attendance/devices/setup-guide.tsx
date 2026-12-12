'use client';

import {
  ArrowRight,
  Check,
  Copy,
  Fingerprint,
  ScanFace,
  Users,
  Wifi,
} from '@/components/icon-set';
import { useState, type ReactNode } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { SyncPlan } from '@/features/attendance/biometric';

/**
 * How a terminal comes to work, in the order somebody actually does it.
 *
 * ── Why this is a tab and not a paragraph on the terminals screen ──────────
 * Installing one of these is a job that crosses two rooms and two people: a
 * serial number copied off the back of a box, four fields typed into a menu on
 * the device itself, a decision about who belongs on it, and then a walk to the
 * wall with everybody whose finger has to go on it. Every one of those steps
 * fails silently. A terminal with the wrong port does not complain — it has no
 * screen to complain on — and a school finds out weeks later that the register
 * has been empty.
 *
 * So the guide is a first-class part of the screen, it says what happens at
 * each step AND what it looks like when that step has worked, and the checklist
 * at the top reads the school's own data rather than asking anybody to
 * self-assess. Somebody halfway through an installation should be able to open
 * this and see which half they are in.
 *
 * ── Why the diagrams are hand-drawn SVG ────────────────────────────────────
 * The one thing a school gets wrong about this hardware is the DIRECTION of the
 * connection. Every instinct says the ERP reaches out to the terminal; it never
 * does, it cannot, and the terminal calls us. That single fact explains why
 * everything on these screens is worded as "queued", why an unplugged device
 * shows work waiting rather than an error, and why nobody needs to open a port
 * to the device. A sentence saying so is read and forgotten. An arrow pointing
 * one way is not.
 */

/* -------------------------------------------------------------------------- */
/* Diagram primitives                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Colours come from the theme rather than from hex, so the diagrams follow the
 * app into dark mode. `vector-effect` keeps hairlines hairlines when the whole
 * drawing is scaled down on a phone — without it, a 1px border becomes 0.4px
 * and disappears on exactly the screens that need it most.
 */
function Box({
  x,
  y,
  w = 150,
  h = 58,
  tone = 'card',
  children,
}: {
  x: number;
  y: number;
  w?: number;
  h?: number;
  tone?: 'card' | 'primary' | 'success' | 'muted';
  children: ReactNode;
}) {
  const fill = {
    card: 'fill-card',
    primary: 'fill-primary-subtle',
    success: 'fill-success-subtle',
    muted: 'fill-muted',
  }[tone];

  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={8}
        className={`${fill} stroke-border`}
        strokeWidth={1}
        vectorEffect="non-scaling-stroke"
      />
      {children}
    </g>
  );
}

/** A line of text inside a box. `dy` is measured from the box's own top. */
function Line({
  x,
  y,
  children,
  strong = false,
  mono = false,
}: {
  x: number;
  y: number;
  children: ReactNode;
  strong?: boolean;
  mono?: boolean;
}) {
  return (
    <text
      x={x}
      y={y}
      textAnchor="middle"
      className={[
        strong ? 'fill-foreground text-[11px] font-semibold' : 'fill-muted-foreground text-[10px]',
        mono ? 'font-mono' : '',
      ].join(' ')}
    >
      {children}
    </text>
  );
}

/** A labelled arrow. `back` draws it right-to-left, for the reply path. */
function Arrow({
  from,
  to,
  y,
  label,
  sub,
  back = false,
}: {
  from: number;
  to: number;
  y: number;
  label?: string;
  sub?: string;
  back?: boolean;
}) {
  const mid = (from + to) / 2;
  return (
    <g>
      <line
        x1={from}
        y1={y}
        x2={to}
        y2={y}
        className={back ? 'stroke-muted-foreground/60' : 'stroke-primary'}
        strokeWidth={1.5}
        strokeDasharray={back ? '4 3' : undefined}
        markerEnd={back ? 'url(#arrow-muted)' : 'url(#arrow-primary)'}
        vectorEffect="non-scaling-stroke"
      />
      {label && (
        <text
          x={mid}
          y={y - 7}
          textAnchor="middle"
          className={`text-[9px] ${back ? 'fill-muted-foreground' : 'fill-primary'}`}
        >
          {label}
        </text>
      )}
      {sub && (
        <text x={mid} y={y + 14} textAnchor="middle" className="fill-muted-foreground text-[9px]">
          {sub}
        </text>
      )}
    </g>
  );
}

/** Both arrowheads, defined once per drawing. */
function Markers() {
  return (
    <defs>
      <marker id="arrow-primary" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M0,0 L8,4 L0,8 z" className="fill-primary" />
      </marker>
      <marker id="arrow-muted" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto">
        <path d="M0,0 L8,4 L0,8 z" className="fill-muted-foreground/60" />
      </marker>
    </defs>
  );
}

/**
 * A drawing, with the one piece of chrome it needs on a phone.
 *
 * The scroll container is not decoration. These diagrams have a minimum width
 * below which the labels collide, so on a narrow screen the honest choice is a
 * drawing you scroll rather than a drawing you cannot read.
 */
function Figure({ caption, minWidth = 620, children }: { caption: string; minWidth?: number; children: ReactNode }) {
  return (
    <figure className="space-y-2">
      <div className="overflow-x-auto rounded-lg border border-border bg-surface p-4">
        <div style={{ minWidth }}>{children}</div>
      </div>
      <figcaption className="text-xs text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}

/* -------------------------------------------------------------------------- */
/* The drawings                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Which way the connection goes.
 *
 * The dashed return arrow is the whole diagram. Everything the ERP wants to
 * tell a terminal — a new person, a clock correction, an erase — travels back
 * on a call the DEVICE made. Nothing here can knock on a terminal's door.
 */
function ConnectionDiagram() {
  return (
    <Figure
      minWidth={660}
      caption="The device always starts the conversation. Anything this system wants to tell it waits in a queue until the device next calls in. That is why every button on these screens says queued rather than sent."
    >
      <svg viewBox="0 0 660 190" className="h-auto w-full" role="img" aria-label="The device calls the system, and instructions travel back on the same call">
        <Markers />

        <Box x={10} y={40} w={150} h={64}>
          <Line x={85} y={64} strong>Platform on the wall</Line>
          <Line x={85} y={80}>eSSL / ZKTeco</Line>
          <Line x={85} y={94} mono>CJXK231160123</Line>
        </Box>

        <Box x={255} y={40} w={150} h={64} tone="muted">
          <Line x={330} y={68} strong>School network</Line>
          <Line x={330} y={84}>LAN, wifi or VPN</Line>
        </Box>

        <Box x={500} y={40} w={150} h={64} tone="primary">
          <Line x={575} y={64} strong>This ERP</Line>
          <Line x={575} y={80} mono>/iclock/cdata</Line>
          <Line x={575} y={94}>Attendance register</Line>
        </Box>

        <Arrow from={162} to={253} y={62} label="every 10 s" sub="“anything for me?”" />
        <Arrow from={407} to={498} y={62} label="HTTP" />

        <Arrow from={498} to={407} y={140} label="queued instructions" back />
        <Arrow from={253} to={162} y={140} label="names, settings, erase" back />

        <text x={330} y={175} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          No port is opened towards the device. Unplug it and the work simply waits.
        </text>
      </svg>
    </Figure>
  );
}

/**
 * The journey one person makes, from a staff record to a working finger.
 *
 * Drawn because the order changed and the old order still half-works. A school
 * that enrols at the keypad first gets a register that functions and never
 * finds out it was doing the hard half by hand, twice.
 */
function EnrolmentDiagram() {
  const steps = [
    { title: 'Added in the ERP', sub: 'Staff record created' },
    { title: 'In the mapped group', sub: 'Or on the whole roll' },
    { title: 'Number allocated', sub: 'Automatically, here' },
    { title: 'Name on the platform', sub: 'Collected on next call' },
    { title: 'Finger or face', sub: 'Registered at the wall' },
  ];

  return (
    <Figure
      minWidth={760}
      caption="Only the last step happens at the platform, and by then the person's name is already on its screen. There is nothing to type at the platform, and no number for anyone to write down."
    >
      <svg viewBox="0 0 760 150" className="h-auto w-full" role="img" aria-label="From a staff record to a registered fingerprint, in five steps">
        <Markers />

        {steps.map((step, index) => {
          const x = index * 152;
          return (
            <g key={step.title}>
              <Box x={x + 6} y={40} w={130} h={58} tone={index === 4 ? 'success' : 'card'}>
                <circle cx={x + 71} cy={32} r={11} className="fill-primary" />
                <text x={x + 71} y={36} textAnchor="middle" className="fill-primary-foreground text-[11px] font-semibold">
                  {index + 1}
                </text>
                <Line x={x + 71} y={68} strong>{step.title}</Line>
                <Line x={x + 71} y={84}>{step.sub}</Line>
              </Box>
              {index < steps.length - 1 && <Arrow from={x + 139} to={x + 155} y={69} />}
            </g>
          );
        })}

        <text x={380} y={128} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          Steps 2 to 4 happen automatically once the rule is saved. Step 5 is the only one that needs someone at the device.
        </text>
      </svg>
    </Figure>
  );
}

/** What the device menu looks like, so nothing has to be guessed at the wall. */
function DeviceMenuDiagram({ host, port }: { host: string; port: string }) {
  return (
    <Figure
      minWidth={620}
      caption="The firmware builds the /iclock path itself. Type the host on its own. A full URL pasted into the address field gives a device that never connects and never reports an error."
    >
      <svg viewBox="0 0 620 200" className="h-auto w-full" role="img" aria-label="The Cloud Server Setting menu on the device, field by field">
        <Markers />

        <Box x={10} y={20} w={120} h={44} tone="muted">
          <Line x={70} y={40} strong>Menu</Line>
          <Line x={70} y={54}>press M/OK</Line>
        </Box>
        <Arrow from={132} to={158} y={42} />
        <Box x={160} y={20} w={120} h={44} tone="muted">
          <Line x={220} y={40} strong>Comm.</Line>
          <Line x={220} y={54}>communication</Line>
        </Box>
        <Arrow from={282} to={308} y={42} />
        <Box x={310} y={20} w={160} h={44} tone="primary">
          <Line x={390} y={40} strong>Cloud Server Setting</Line>
          <Line x={390} y={54}>ADMS on some firmware</Line>
        </Box>

        <rect x={10} y={92} width={600} height={94} rx={8} className="fill-card stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />

        <text x={26} y={112} className="fill-muted-foreground text-[10px]">Server Address</text>
        <text x={190} y={112} className="fill-foreground font-mono text-[11px] font-semibold">{host}</text>
        <line x1={26} y1={120} x2={594} y2={120} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />

        <text x={26} y={138} className="fill-muted-foreground text-[10px]">Server Port</text>
        <text x={190} y={138} className="fill-foreground font-mono text-[11px] font-semibold">{port}</text>
        <line x1={26} y1={146} x2={594} y2={146} className="stroke-border" strokeWidth={1} vectorEffect="non-scaling-stroke" />

        <text x={26} y={164} className="fill-muted-foreground text-[10px]">Enable Domain Name</text>
        <text x={190} y={164} className="fill-foreground text-[11px] font-semibold">OFF</text>
        <text x={300} y={164} className="fill-muted-foreground text-[9px]">unless the address above is a name, not an IP</text>

        <text x={26} y={180} className="fill-muted-foreground text-[10px]">Proxy Server</text>
        <text x={190} y={180} className="fill-foreground text-[11px] font-semibold">OFF</text>
      </svg>
    </Figure>
  );
}

/** One morning, from a finger on glass to a row in the register. */
function DayDiagram() {
  return (
    <Figure
      minWidth={720}
      caption="A punch is one moment in time, but the register keeps one row for each person each day. The first punch and the last punch are kept, and so is the number of punches in between. A day written by the device is marked as the device's, so a parent who disagrees can be given an answer."
    >
      <svg viewBox="0 0 720 140" className="h-auto w-full" role="img" aria-label="A punch becoming a row in the attendance register">
        <Markers />

        <Box x={6} y={34} w={130} h={56}>
          <Line x={71} y={58} strong>08:04 — finger</Line>
          <Line x={71} y={74}>Platform matches PIN</Line>
        </Box>
        <Arrow from={139} to={165} y={62} />

        <Box x={167} y={34} w={130} h={56}>
          <Line x={232} y={58} strong>Uploaded</Line>
          <Line x={232} y={74}>at once, or in batches</Line>
        </Box>
        <Arrow from={300} to={326} y={62} />

        <Box x={328} y={34} w={130} h={56}>
          <Line x={393} y={58} strong>PIN → person</Line>
          <Line x={393} y={74}>unmapped is dropped</Line>
        </Box>
        <Arrow from={461} to={487} y={62} />

        <Box x={489} y={34} w={130} h={56} tone="success">
          <Line x={554} y={54} strong>Register</Line>
          <Line x={554} y={70}>first in · last out</Line>
          <Line x={554} y={84}>marked “device”</Line>
        </Box>

        <text x={360} y={122} textAnchor="middle" className="fill-muted-foreground text-[10px]">
          A punch turns absent into present. It never overrides leave, a holiday, or a late mark recorded by hand.
        </text>
      </svg>
    </Figure>
  );
}

/* -------------------------------------------------------------------------- */
/* Copyable connection details                                                */
/* -------------------------------------------------------------------------- */

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className="h-7 shrink-0 gap-1.5 px-2 text-xs"
      onClick={() => {
        void navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      aria-label={`Copy ${label}`}
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </Button>
  );
}

function Field({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-border py-2 last:border-0">
      <div className="min-w-0">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="truncate font-mono text-sm text-foreground">{value}</p>
        {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
      </div>
      <CopyButton value={value} label={label} />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The steps                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One step, with its state read from the school's own data.
 *
 * `done` is never self-assessed. Somebody who has typed the address into a
 * terminal believes step two is finished; the only thing that proves it is a
 * device that has called in. Reading the answer from the data is what lets this
 * page disagree with the person following it, which is the entire value of a
 * checklist during an installation that has gone wrong.
 */
function Step({
  index,
  title,
  where,
  done,
  children,
}: {
  index: number;
  title: string;
  where: string;
  done: boolean;
  children: ReactNode;
}) {
  return (
    <section className="relative pl-11">
      <span
        className={`absolute left-0 top-0 flex size-8 items-center justify-center rounded-full text-sm font-semibold ${
          done
            ? 'bg-success text-success-foreground'
            : 'bg-primary-subtle text-primary-subtle-foreground'
        }`}
        aria-hidden
      >
        {done ? <Check className="size-4" /> : index}
      </span>

      <div className="space-y-3 pb-8">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="text-sm font-semibold text-foreground">{title}</h3>
          <Badge variant={done ? 'success' : 'secondary'} className="font-normal">
            {done ? 'Done' : where}
          </Badge>
        </div>
        {children}
      </div>
    </section>
  );
}

export function SetupGuide({
  origin,
  devices,
  live,
  plan,
}: {
  origin: string;
  devices: number;
  live: number;
  plan: SyncPlan;
}) {
  const url = new URL(origin);
  const host = url.hostname;
  const port = url.port || (url.protocol === 'https:' ? '443' : '80');

  const registered = devices > 0;
  const connected = live > 0;
  const ruled = plan.configured;
  // Everybody the rule covers is on the terminals, and at least one of them has
  // actually put a finger on the glass. Both halves, because a school with the
  // rule saved and nobody enrolled has not finished.
  const biometrics = plan.enrolled > 0 && plan.awaitingBiometrics === 0;

  return (
    <div className="space-y-8">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Before anything else: which way the wires go</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 pt-0">
          <p className="text-sm text-muted-foreground">
            Nothing on these screens reaches out to a terminal. Each device sits on the school&rsquo;s
            own network and calls this server roughly every ten seconds to ask whether there is
            anything for it. That is why every button here is worded as{' '}
            <span className="font-medium text-foreground">queued</span>, and why a switched-off platform is never an error. The work simply waits for
            it.
          </p>
          <ConnectionDiagram />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Setting one up, step by step</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="relative">
            {/* The spine. Stops short of the last marker so it does not dangle. */}
            <span className="absolute left-4 top-8 bottom-8 w-px bg-border" aria-hidden />

            <Step
              index={1}
              title="Register the platform here"
              where="On this screen"
              done={registered}
            >
              <p className="text-sm text-muted-foreground">
                Open the <span className="font-medium text-foreground">Platforms</span> tab and press{' '}
                <span className="font-medium text-foreground">Add platform</span>. It asks for two
                things: where the device is — &ldquo;Main gate&rdquo;, &ldquo;Staff room&rdquo; —
                and the serial number printed on a sticker underneath or behind it.
              </p>
              <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                The serial number is the only way these platforms identify themselves. Anything
                arriving from a serial not registered here is dropped. So
                nothing can file attendance just by being plugged in.
              </p>
            </Step>

            <Step
              index={2}
              title="Point the platform at this server"
              where="At the device"
              done={connected}
            >
              <p className="text-sm text-muted-foreground">
                On the device itself, walk the menu below and type in these two values. Leave every
                other field on that screen alone.
              </p>

              <div className="rounded-lg border border-border p-3">
                <Field
                  label="Server address"
                  value={host}
                  hint="Copy this exactly. Enter the host on its own, with no http://, no path and no trailing slash."
                />
                <Field
                  label="Port"
                  value={port}
                  hint={
                    url.protocol === 'https:'
                      ? 'Turn HTTPS on at the device as well. It is required, not optional — see below.'
                      : undefined
                  }
                />
                <Field
                  label="Full endpoint, for reference only"
                  value={`${origin}/iclock/cdata`}
                  hint="What the device will finally call. This is useful for testing from a laptop, but not for the address field."
                />
              </div>

              <DeviceMenuDiagram host={host} port={port} />

              <p className="rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-xs text-warning-foreground">
                Save, and the device restarts its connection. Within about ten seconds its card on
                the Platforms tab turns <span className="font-medium">Connected</span>. If it does
                not, the address or the port is wrong — the platform has no way to tell you so.
              </p>

              {url.protocol === 'https:' ? (
                <div className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                  <p className="font-medium text-foreground">
                    Two ways this fails silently. Both look like a device that simply never
                    connects.
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4">
                    <li>
                      <span className="font-medium text-foreground">
                        Typing the address from memory.
                      </span>{' '}
                      Use the value above, not the address on your browser&rsquo;s address bar and
                      not the one on the marketing site. Shortened forms of it answer a redirect,
                      and this firmware does not follow redirects — it files nothing and still
                      reports success.
                    </li>
                    <li>
                      <span className="font-medium text-foreground">
                        A platform that cannot do HTTPS.
                      </span>{' '}
                      Older push-protocol models are plain HTTP only. This server does not accept
                      plain HTTP on any address — port 80 answers a redirect the device ignores. If
                      the device menu has no HTTPS or SSL switch, it cannot reach this server
                      directly and needs a relay on the school network. Ask us for one rather than
                      changing the port.
                    </li>
                  </ul>
                </div>
              ) : null}
              <p className="text-xs text-muted-foreground">
                These platforms identify themselves by serial number alone. Keep them on the
                school&rsquo;s own network or behind a VPN — the protocol has
                no place for a password.
              </p>
            </Step>

            <Step
              index={3}
              title="Say who belongs on the platforms"
              where="Staff on platforms tab"
              done={ruled}
            >
              <p className="text-sm text-muted-foreground">
                Choose a staff group, or the whole roll, and every active member is enrolled
                in one press. The number each person is known by on the device
                is given out here. Nobody types one, and nobody has to keep a
                list of which numbers are free.
              </p>
              <p className="text-sm text-muted-foreground">
                Leave <span className="font-medium text-foreground">Keep this in step automatically</span>{' '}
                switched on and the rule keeps working by itself: somebody joining the group is
                enrolled and pushed without anybody opening this screen, and somebody who stops
                being active staff is taken off every terminal.
              </p>
              <EnrolmentDiagram />
            </Step>

            <Step
              index={4}
              title="Register the finger or face at the device"
              where="At the device"
              done={biometrics}
            >
              <p className="text-sm text-muted-foreground">
                This is the only step nobody can do from a screen, and by now it is the short one.
                Each person&rsquo;s name is already on the terminal, so there is nothing to type in:{' '}
                <span className="font-medium text-foreground">
                  Menu → User Mgt. → find their name → Fingerprint or Face
                </span>
                , and follow the prompts on the device.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="rounded-lg border border-border p-3">
                  <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <Fingerprint className="size-4" /> Fingerprints
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Enrol two fingers per person, on different hands. A cut, a plaster or a cold
                    morning is otherwise a person who cannot mark their own attendance.
                  </p>
                </div>
                <div className="rounded-lg border border-border p-3">
                  <p className="flex items-center gap-2 text-sm font-medium text-foreground">
                    <ScanFace className="size-4" /> Faces
                  </p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Enrol at the height and lighting the device will actually be used in. A face
                    captured in a bright office is refused at a dim corridor door.
                  </p>
                </div>
              </div>
              <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
                What was registered comes back here on the terminal&rsquo;s next sync, so the{' '}
                <span className="font-medium text-foreground">Staff on platforms</span> tab shows who has still not registered a finger. Those are the people who will
                be turned away tomorrow morning.
              </p>
            </Step>

            <Step index={5} title="From then on, it runs" where="Every day" done={false}>
              <p className="text-sm text-muted-foreground">
                Nobody needs to open this page again on an ordinary day. Punches arrive, the
                register fills itself in, and the only job left for the office
                is closing the day. A missing punch at 09:05 is a late bus.
                The same missing punch at 16:00 is an absence. Only a person
                can tell which.
              </p>
              <DayDiagram />
            </Step>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">When something is wrong</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="pb-2 pr-4 text-xs font-medium text-muted-foreground">What you see</th>
                  <th className="pb-2 pr-4 text-xs font-medium text-muted-foreground">What it means</th>
                  <th className="pb-2 text-xs font-medium text-muted-foreground">What to do</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {[
                  {
                    seen: 'Never heard from',
                    means: 'The device has never reached this server at all.',
                    fix: 'Almost always the address or the port. Check the host has no http:// in front of it and no path after it, and that it matches step 2 character for character.',
                  },
                  {
                    seen: 'Never heard from, and the address looks right',
                    means:
                      'Either a shortened address that answers a redirect, or a platform with no HTTPS. The firmware follows neither, and reports success either way.',
                    fix: 'Re-copy the address from step 2 instead of retyping it. If that changes nothing, check the device menu for an HTTPS or SSL switch. A platform without one cannot reach this server and needs a relay on the school network.',
                  },
                  {
                    seen: 'Idle',
                    means: 'It was talking and has missed several polls.',
                    fix: 'The network, usually, rather than the device. Check the wifi or cable before walking over.',
                  },
                  {
                    seen: 'Not responding',
                    means: 'A day or more of silence.',
                    fix: 'Walk over and look at it. Nothing queued for it arrives until it is back.',
                  },
                  {
                    seen: 'Name on the platform, no fingerprint',
                    means: 'The push worked; nobody has enrolled at the device.',
                    fix: 'Step 4 above. Or, if this replaced a failed unit, restore the stored fingerprints from another platform.',
                  },
                  {
                    seen: 'PINs mapped to nobody',
                    means: 'The platform holds people this system never put there — a vendor test user, or somebody enrolled at the keypad.',
                    fix: 'The “What the platforms hold” tab lists them. Each is a finger that still works and belongs to nobody.',
                  },
                  {
                    seen: 'The platform says it holds more people than we have',
                    means: 'A sync did not finish.',
                    fix: 'Sync from that platform again, and check it is not still uploading.',
                  },
                  {
                    seen: 'Punches on the wrong date',
                    means: 'The device clock. It decides which day a punch belongs to.',
                    fix: 'Advanced settings → Set the clock. Leave “Force the device timezone” blank.',
                  },
                ].map((row) => (
                  <tr key={row.seen} className="align-top">
                    <td className="py-2.5 pr-4 font-medium text-foreground">{row.seen}</td>
                    <td className="py-2.5 pr-4 text-muted-foreground">{row.means}</td>
                    <td className="py-2.5 text-muted-foreground">{row.fix}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-3 sm:grid-cols-3 2xl:grid-fill-3">
        {[
          {
            icon: Wifi,
            title: 'A platform that is off is not an error',
            body: 'Everything queued for it is collected whenever it comes back. Nothing is lost by unplugging one.',
          },
          {
            icon: Users,
            title: 'Adding a platform never means re-enrolling',
            body: 'A newly registered platform gets the whole staff list by itself, and stored fingerprints can be copied onto it.',
          },
          {
            icon: Fingerprint,
            title: 'Removing somebody removes their finger',
            body: 'Un-enrolling queues a delete onto every platform. What they were already recorded for is untouched.',
          },
        ].map((note) => (
          <div key={note.title} className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
            <note.icon className="size-4 text-muted-foreground" />
            <p className="mt-2 text-sm font-medium text-foreground">{note.title}</p>
            <p className="mt-1 text-xs text-muted-foreground">{note.body}</p>
          </div>
        ))}
      </div>

      <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
        Next: <ArrowRight className="size-3.5" />
        <span className="font-medium text-foreground">Platforms</span> to register a device, then{' '}
        <span className="font-medium text-foreground">Staff on platforms</span> to say who belongs
        on them.
      </p>
    </div>
  );
}
