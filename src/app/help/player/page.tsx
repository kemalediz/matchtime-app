import { ownPageUrlMetadata } from "@/lib/page-canonical";
import { isGuestGroupInviteEnabled } from "@/lib/guest-group-invite-flag";
import { POOL_CONFIRM } from "@/lib/pool/rules";
import { POOL_NEAR_MISS_MAX_MILES, isPoolNearMissEnabled } from "@/lib/pool/near-miss";

export const metadata = { title: "Player guide", ...ownPageUrlMetadata("/help/player") };

export default function PlayerGuidePage() {
  return (
    <>
      <h2 className="!mt-0">Player guide</h2>
      <p>
        You&apos;re in a WhatsApp group where MatchTime runs the admin.
        Everything you need to do, you do right in the chat. There&apos;s no
        app to install.
      </p>

      <h3>The one rule: tag it for anything but In or Out</h3>
      <p>
        MatchTime picks up <code>IN</code> and <code>OUT</code>{" "}on its own,
        yours or a teammate&apos;s.
        For anything else (questions, teams, stats) tag it: type @ and pick
        Match Time from the list, so it shows as{" "}
        <strong>@Match Time</strong>{" "}in your message. Typing the name or
        replying to MatchTime is not enough: without the tag it stays quiet.
        Everything else in the group, like the
        jokes and the arguments about last week&apos;s penalty, it leaves
        alone. Tagged messages are answered straight away; plain In and Out
        messages are picked up within about 10 minutes (straight away in the
        last hour before kickoff).
      </p>

      <h3 id="welcome-dm">New to the group? Your welcome message</h3>
      <p data-testid="guide-welcome-dm">
        The first time you join a club&apos;s players&apos; group, MatchTime
        sends you one private message about how that group works: how to say
        In or Out, the bench, the list, and a line for each thing your club
        uses, like teams, ratings, match fees and reminders. It only mentions
        what your club has switched on. You get it once per club. If you join
        between 22:00 and 08:00, it arrives at 08:00.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="signup">1. Saying you&apos;re in</h2>

      <p>Type it the way you normally would:</p>
      <ul>
        <li><code>IN</code></li>
        <li><code>I&apos;m in</code> or <code>count me in</code></li>
        <li><code>I&apos;ll play</code></li>
      </ul>

      <p>
        MatchTime reacts to your message with <strong>✅</strong>{" "}when
        you&apos;re in the squad. If the squad is already full you get{" "}
        <strong>🪑</strong>: you&apos;re on the bench (see below).
      </p>

      <h3>Maybe</h3>
      <p>
        Not sure yet? Say so (<code>maybe</code>,{" "}
        <code>in if my back holds up</code>). A maybe doesn&apos;t take a
        squad spot and gets no reaction. A day before kickoff MatchTime DMs
        you to ask whether you&apos;re in or out, unless you&apos;ve already
        decided. Just reply <code>IN</code> or <code>OUT</code>.
      </p>

      <h3>Saying in for someone in the group</h3>
      <ul>
        <li><code>me and Steve both in</code></li>
      </ul>
      <p>
        If Steve is already a player in your group, MatchTime reacts 👍 and
        posts the updated squad. Bringing someone new? See{" "}
        <a href="#friend">Bringing a friend</a>.
      </p>

      <h3>Adding names to the list</h3>
      <p>
        If your group likes copying the squad list and adding names at the
        bottom, that works too: forward MatchTime&apos;s latest list with the
        new names on the end and they&apos;re signed up.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="friend">2. Bringing a friend</h2>

      <p>
        Say it in the group the way you normally would, no need to tag
        MatchTime:
      </p>
      <ul>
        <li><code>my friend Ali is coming</code></li>
        <li><code>my brother can play</code></li>
        <li><code>+1</code></li>
      </ul>
      <p>
        MatchTime reacts <strong>✉️</strong> and DMs you a personal link for
        your friend. Forward it to them. Each friend needs their own link.
      </p>
      <p>
        Your friend opens the link, fills in their details and sends the
        WhatsApp code the page gives them. They are not in the game until
        they send that code. Once they do:
      </p>
      <ul>
        <li>They are booked into the match, or onto the bench if the squad is full.</li>
        <li>They join the MatchTime player pool, so they hear about other games near them.</li>
        <li>The group is told, for example <em>Ali Y. (Shane&apos;s friend) is in</em>.</li>
      </ul>
      <p>
        The link works until kick-off. If your friend can&apos;t make it after
        all, they can give their place back by replying to MatchTime on
        WhatsApp or with the button on their link&apos;s page.
      </p>
      <p>
        Your friend pays like any guest: if your club collects match fees,
        they get their own pay link after the game (in a club with a monthly
        squad, as a pay as you go player). When an organiser adds someone
        themselves, that person goes straight on the list, with no link.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="dropping-out">3. Dropping out</h2>

      <p>Just say so:</p>
      <ul>
        <li><code>OUT</code></li>
        <li><code>can&apos;t make it</code></li>
        <li><code>not playing tonight, work</code></li>
      </ul>
      <p>
        Reaction: <strong>👋</strong>. If there&apos;s a bench, the spot is
        offered to the bench straight away. If not, MatchTime asks the group for a
        replacement.
      </p>

      <h3>Replacements</h3>
      <p>
        Found someone in the group to take your place? Say it:{" "}
        <code>I&apos;m out, Sam is replacing me</code>, or for someone else,{" "}
        <code>Sam is replacing Joe</code>. The replacement takes the leaving
        player&apos;s place in the squad.
        If the teams are already out, they step into that player&apos;s team
        as well, so nobody has to redo the teams.
      </p>

      <h3>Dropping someone else</h3>
      <p>
        If a teammate has told you they can&apos;t make it, say so in the
        group (<code>Joe can&apos;t make it tonight</code>), no need to tag
        MatchTime. Moving someone to the bench is for the organiser and
        admins.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="bench">4. The bench</h2>

      <p>
        When the squad is full, late Ins go on the bench 🪑 in the order they
        came in. When a confirmed player drops,{" "}
        <strong>the first player on the bench moves up</strong> straight
        away. MatchTime tells the group and sends him a DM.
      </p>
      <p>
        Moved up but can&apos;t make it? Reply <code>OUT</code> and the next
        player on the bench takes the place. Nobody is ever taken off the
        bench for not replying. If you asked to go on the bench while
        there were places open, MatchTime leaves you there; say{" "}
        <code>IN</code> whenever you want to play.
      </p>
      <p id="no-squad-limit">
        Some clubs have <strong>no squad limit</strong>: everyone who says{" "}
        <code>IN</code> plays, however many there are, so there is no bench
        at all. The teams are whoever is in, split into two even sides.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="questions">5. Asking MatchTime questions</h2>

      <p>Tag it and ask. The answer is posted in the group:</p>
      <ul>
        <li><code>@Match Time how many are we?</code></li>
        <li><code>@Match Time who&apos;s playing?</code></li>
        <li><code>@Match Time what time is kickoff?</code></li>
        <li><code>@Match Time top 5 rated players this season</code></li>
        <li><code>@Match Time who&apos;s played the most?</code></li>
        <li><code>@Match Time most Man of the Match awards all time</code></li>
      </ul>
      <p>
        Stats questions work for &quot;this season&quot;, &quot;all
        time&quot; or a period like &quot;the last 3 months&quot;. Say{" "}
        <code>@Match Time my stats</code> and your own stats page link comes
        to you by DM.
      </p>
      <p>
        Anything else? Tag it and ask in your own words, for example{" "}
        <code>@Match Time what did Sam say about parking?</code>. MatchTime
        answers from what it knows about your club (the next match, the
        squad and the bench, the stats and the recent chat), or tells you
        plainly when it doesn&apos;t know. Asking never changes anything.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="teams">6. Teams</h2>

      <p>Anyone can ask MatchTime to split the confirmed squad:</p>
      <ul>
        <li><code>@Match Time generate the teams</code></li>
      </ul>
      <p>
        It uses everyone&apos;s rating and preferred position to make two
        even sides, and posts both line-ups. You can also count someone in who
        already replied for this match:{" "}
        <code>@Match Time generate the teams including Dan</code>.
      </p>
      <p>
        Want a change? <code>@Match Time swap Dan with Leo</code> swaps two
        players, and <code>@Match Time swap the colours</code> swaps the
        bibs. The organiser can also edit the teams from the dashboard.
      </p>
      <p>
        Want two players kept apart, or on the same side? Say so when you ask
        for the teams, for example{" "}
        <code>@Match Time generate the teams, keep Dan and Leo apart</code>, or
        once they are out: <code>@Match Time keep Dan and Leo apart</code>{" "}
        makes the fewest swaps to split them. MatchTime confirms it in its
        reply, and if it can&apos;t (for example it clashes with another
        request), it says so.
      </p>
      <p>
        Tired, ill, injured or on fire? Tell MatchTime, for example{" "}
        <code>@Match Time I&apos;m tired, go easy on my rating for this match</code>
        . It tells you the adjustment it will make when the teams are made, for
        that match only (for example -0.5), never your rating. Want a different
        amount? Say <code>@Match Time make it -1</code>, or{" "}
        <code>@Match Time cancel my adjustment</code>. You can say the same
        about a teammate&apos;s injury, and an organiser can set the adjustment
        for anyone.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="match-day">7. Before the match</h2>
      <ul>
        <li>
          <strong>Daily update at 17:00.</strong>{" "}The squad so far, and a call
          for players if you&apos;re short. Once the squad is full it asks
          for people to go on the bench, and it stops once there are 3 on
          the bench.
        </li>
        <li>
          <strong>Extra calls if you&apos;re short</strong> on match morning
          and in the last few hours before kickoff. Once the squad is full
          they stop.
        </li>
        <li>
          <strong>About 2 hours before kickoff</strong>: a reminder
          to bring goalie gloves, a ball and spare bibs.
        </li>
      </ul>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="after-match">8. After the match</h2>

      <h3>Score</h3>
      <p>
        About an hour after the match ends, MatchTime asks for the score.
        Anyone who played can post it:
      </p>
      <ul>
        <li><code>7-3</code></li>
        <li><code>we won 5-4</code></li>
        <li><code>bibs 9, no bibs 4</code></li>
        <li><code>Dan&apos;s team won 5-3</code></li>
      </ul>
      <p>
        Call the teams whatever your club calls them: their colours, bibs and
        no bibs, or a player&apos;s team. If MatchTime can&apos;t tell which
        team you mean, it asks once (for example{" "}
        <em>Which team was &quot;bibs&quot;: Red or Yellow?</em>) and records
        the score from the answer. The side wearing the bibs can change from
        week to week, so next time it asks again and says what it was last
        time, unless an admin has named the teams in the settings.
      </p>

      <h3>Ratings and Man of the Match</h3>
      <p>
        From <strong>08:00 the next morning</strong>, everyone who played gets
        a personal link by DM. Tap it and you&apos;re signed in, no password.
        Rate the other players from 1 to 10 and pick your Man of the Match.
        It takes about a minute, and the link works for 5 days.
      </p>
      <p>
        If you haven&apos;t rated yet you get a friendly nudge at 18:00 each
        day, for up to 5 days. It stops the moment you submit.
      </p>
      <p>
        <strong>Man of the Match</strong> is announced in the group as soon
        as everyone has voted (between 09:00 and 21:00), or from day 5 at the
        latest.
      </p>

      <h3>Paying</h3>
      <p>
        If your organiser has switched on payments, you get a pay link by DM
        after the game. It shows the ways your club takes payment, which can
        be card, Apple Pay, Google Pay, pay by bank or paying the collector
        directly. If you haven&apos;t paid, you&apos;ll get a reminder.
      </p>

      <h3 id="partner-asks">A partner club is a player short</h3>
      <p>
        Your club may be paired with nearby clubs. When one of them is short,
        MatchTime can post its ask in your group. Fancy a game? Reply{" "}
        <code>IN</code>{" "}to that post, or tap its link, and MatchTime confirms
        with you by DM. Your number isn&apos;t shared with the other club. An{" "}
        <code>IN</code>{" "}that isn&apos;t a reply to the ask is for your own
        club&apos;s game, as always. Once you&apos;re in, you&apos;re not in the
        other club&apos;s group, so MatchTime DMs you a reminder with the
        time, the venue and the fee, when one is set. It goes at 17:00 on match
        day (the evening before for a game before 18:00), or later if the club
        has quiet hours then. You also get the team sheet by DM when the teams
        are made and whenever they change before kickoff, a DM if the kickoff
        time or the format changes, the kit reminder
        when the club sends one, and the rating request after the game.
      </p>

      <h3>Played for a partner club?</h3>
      <p>
        If you played for another club through a partner club ask, MatchTime
        DMs you once after the game with a link to join the MatchTime player
        pool, so you hear about games near you when your own club isn&apos;t
        playing. It&apos;s up to you: you can play for partner clubs without
        joining. The link works for 14 days.
      </p>

      {isGuestGroupInviteEnabled() && (
        <>
          <h3 id="guest-joins-group">Played as a guest? Joining that club&apos;s group</h3>
          <p data-testid="guide-guest-joins-group">
            After you play for a club as a guest, MatchTime may DM you once,
            the morning after, to ask whether you&apos;d like to join that
            club&apos;s WhatsApp group to hear about its games. Just
            reply yes, no or not now to that message (or tap the link in it
            for <strong>Join</strong>, <strong>No thanks</strong> or{" "}
            <strong>Not now</strong>). If you say yes and the club agrees, you
            get the group&apos;s invite link (or the organisers add you). No
            means MatchTime won&apos;t ask again for that club. Not now means
            it asks again after your next game there, three times at most.
            It&apos;s up to you: you can keep playing as a guest without
            joining.
          </p>
        </>
      )}

      <h3 id="player-pool">More games: the MatchTime player pool</h3>
      <p>
        Want to play more than your own club&apos;s games? Join the MatchTime
        player pool at{" "}
        <a href="https://matchtime.ai/play" className="text-blue-600 underline">matchtime.ai/play</a>,
        or turn on <strong>Play elsewhere too</strong>{" "}on your profile. When a
        game near you is a player short, MatchTime sends you a WhatsApp
        message and you decide each time. The offer stays open until kickoff,
        or until the places are filled. It&apos;s optional: your own
        club&apos;s games work the same whether you join or not.
      </p>
      <p>
        Signing up asks only your name, your postcode area and the days you
        can play. If you sign up at matchtime.ai/play, or your profile has no
        phone number yet, the page then gives you a WhatsApp message with a
        code. Open WhatsApp and press send, from the phone of the person
        who&apos;ll play: it confirms that number. MatchTime can&apos;t
        message you until you&apos;ve sent it, so you&apos;re not in before
        then. The code works for up to {POOL_CONFIRM.codeTtlDays} days.{" "}
        From a profile that already has your phone number, you&apos;re in
        straight away, with no code.
      </p>
      <p>
        Once you&apos;re in, MatchTime asks you on WhatsApp which times
        suit you on those days, which formats you play and how far you will
        travel to a game. Just reply in your own words, for example
        <code>weekday evenings after 7pm, 5-a-side or 7-a-side, up to 5 miles</code>, and
        it tells you what it saved. Until you say, any time on your days and
        any format count as fine. Want to change them later? Message
        MatchTime the same way at any time (<code>I can do Thursdays from 8
        now</code>, <code>only 11-a-side please</code>, <code>I can go up to 10 miles</code>),
        or edit them on your pool page, which opens from the link in any pool message.
      </p>
      <p>
        Looking for a game now? Message MatchTime privately, for example{" "}
        <code>when&apos;s the next game?</code>{" "}or{" "}<code>can you sign me up?</code>, and it
        tells you the games near you that need players, each with its link to
        take a place. If a game&apos;s club hasn&apos;t asked the player pool,
        MatchTime checks with its organiser first and lets you know. Nothing
        open? It tells you so, with your saved settings.
      </p>
      {isPoolNearMissEnabled() && (
        <p data-testid="guide-pool-further">
          Now and then MatchTime may offer you a game a little further than
          your travel distance, up to {POOL_NEAR_MISS_MAX_MILES} miles from
          the pitch, once nearby players have had their chance. It comes as a
          question: the message says how far the game is and what your own
          distance is, and you answer it like any other offer. Only you see
          it, and your home area is never shown to anyone.
        </p>
      )}

      {/* ───────────────────────────────────────────────── */}
      <h2 id="emoji-reference">9. Reactions quick reference</h2>

      <ul>
        <li><strong>✅</strong>: you&apos;re in the squad</li>
        <li><strong>🪑</strong>: you&apos;re on the bench (squad was full)</li>
        <li><strong>👋</strong>: you&apos;ve dropped out</li>
        <li><strong>👍</strong>: got it, for a message about someone else or a score</li>
        <li><strong>✉️</strong>: I&apos;ve DMed you a link for your friend</li>
        <li><strong>⚽</strong>: teams posted</li>
        <li>No reaction on a maybe: you&apos;ll get a DM before kickoff</li>
      </ul>

      <p>
        A plain In or Out can take up to about 10 minutes to get its reaction.
        Don&apos;t send it again: it&apos;s already queued.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="profile">10. Your stats page and profile</h2>

      <p>
        Every rating and result builds into your own stats page: your rating
        over time, Man of the Match awards, games played, wins, form, who you
        play best with, your rivalries, badges, the squad leaderboard and the
        Team of the Season. Open it from any link MatchTime sends you, or sign
        in at{" "}
        <a href="https://matchtime.ai" className="text-blue-600 underline">matchtime.ai</a>.
      </p>
      <p>On your profile you can also:</p>
      <ul>
        <li>Set your preferred positions</li>
        <li>Add your phone number (so you get rating links by DM)</li>
      </ul>

      <h3>Too many DMs?</h3>
      <p>
        DM MatchTime <code>stop</code> to turn off everything except payment
        messages, or <code>stop ratings</code> to turn off just the rating
        links and reminders. Send <code>start messages</code> or{" "}
        <code>start ratings</code> to turn them back on.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="tips">11. Tips</h2>

      <ul>
        <li>
          <strong>Say IN early.</strong> The squad fills in the order people
          commit, so first in means first on the pitch.
        </li>
        <li>
          <strong>One message is enough.</strong>{" "}No need to say &quot;count
          me in&quot; and then &quot;IN&quot;.
        </li>
        <li>
          <strong>Use real words.</strong>{" "}&quot;I&apos;ll play&quot; and
          &quot;can&apos;t make it&quot; both work.
        </li>
        <li>
          <strong>Nicknames are fine.</strong> MatchTime matches short names
          and nicknames to players it already knows.
        </li>
        <li>
          <strong>Rate when the link lands.</strong>{" "}It takes a minute and
          keeps next week&apos;s teams fair.
        </li>
      </ul>
    </>
  );
}
