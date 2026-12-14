import { footballFormatsWords } from "@/components/landing/landing-content";
import { firstMonthsFree } from "@/lib/i18n/free-period";
import {
  STANDARD_PER_GAME_MAX_LABEL,
  STANDARD_PRICE_LABEL,
  standardPerPlayerPerGameLabel,
  standardWeeksPlayedLabel,
} from "@/lib/club-price-words";
import { setupHoldEnabledForRequest } from "@/lib/setup-hold-flag";
import { CONNECT_HOW_LONG, holdHowItWorksSentence } from "@/lib/setup-hold-public-copy";
import { isPictureReadingEnabled } from "@/lib/picture-reading-flag";
import { ownPageUrlMetadata } from "@/lib/page-canonical";
import { isGuestGroupInviteEnabled } from "@/lib/guest-group-invite-flag";
import { POOL_NEAR_MISS_MAX_MILES, isPoolNearMissEnabled } from "@/lib/pool/near-miss";

export const metadata = { title: "Organiser guide", ...ownPageUrlMetadata("/help/admin") };

export default async function AdminGuidePage() {
  // With the approval hold on, approval does not make MatchTime speak: it
  // waits for the organiser's GO. The guide says so from the moment the
  // flag is on (src/lib/setup-hold-public-copy.ts); off, it reads as before.
  const holdOn = await setupHoldEnabledForRequest();
  const holdSentence = holdHowItWorksSentence(holdOn);
  // Picture reading (2026-10-14): described only while it is switched on.
  const picturesOn = isPictureReadingEnabled();
  return (
    <>
      <h2 className="!mt-0">Organiser guide</h2>
      <p>
        You run the group. This guide walks through what MatchTime does for
        you each week, and what you can check or fix from the dashboard.
        MatchTime costs up to {STANDARD_PRICE_LABEL}{" "}a month per group, and you only pay for
        the weeks you play. {firstMonthsFree("en")}. See{" "}
        <a href="#club-fee">Club fee</a> below.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="setup">1. Getting started</h2>

      <h3>Sign up and create your club</h3>
      <p>
        Sign up and hit <strong>Create organisation</strong>. Give it the same
        name as your WhatsApp group so it&apos;s obvious when MatchTime posts
        there. If you have a WhatsApp chat export, the setup wizard can read it
        and suggest your player list and schedule.
      </p>

      <h3>We&apos;ll help you add MatchTime to your WhatsApp group</h3>
      <p>
        Sign up and we&apos;ll get your group connected, {CONNECT_HOW_LONG}.
        Nothing else changes for your players: they keep saying In and Out as
        they always have.{holdSentence ? ` ${holdSentence}` : ""}{" "}
        {holdOn ? "Once you have said GO" : "Once it's in your group"}, MatchTime:
      </p>
      <ul>
        <li>Reads messages in your group, and only acts on In, Out and messages that tag <strong>@Match Time</strong></li>
        <li>Reacts ✅ (in the squad), 🪑 (bench) or 👋 (dropped) to attendance messages</li>
        <li>Posts updates and sends DMs around each match</li>
      </ul>
      <p>
        Don&apos;t like it? Remove it from the group. You can also switch
        individual features off in <strong>Settings</strong>.
      </p>

      <h3 id="club-fee">Club fee</h3>
      <p>
        {firstMonthsFree("en")}, counted from the day MatchTime goes live in
        your group.
        No card is needed to start.
      </p>
      <p>
        After that you only pay for the weeks you play: up to {STANDARD_PRICE_LABEL}{" "}a month
        per WhatsApp group, VAT included, for the whole group rather than
        each player. After each month MatchTime counts the games your group
        played out of the games it had scheduled, and the card on file is
        charged for those only, the morning after the month ends. Play 3
        weeks out of 4 and it&apos;s {standardWeeksPlayedLabel(3, 4)}. Play none, or take a summer
        break, and nothing is charged.
      </p>
      <p>
        The <strong>money collector</strong> (the person who collects the
        match fees, set in <strong>Settings</strong>) adds a card. If no money
        collector is set, the club owner is asked instead. Nothing is taken
        when the card is added.
      </p>
      <p>
        Nine days before your free period ends, MatchTime sends a reminder by
        WhatsApp with a link to your billing page, and another two days
        before the end if there is still no card. If the free period ends
        without a card, MatchTime keeps running for a week. After that week
        it goes quiet in your group until a card is added: no posts, no
        replies, and nothing is said in the group. Your players, matches and
        stats are all kept, and MatchTime starts again within a few minutes
        of a card being added.
      </p>
      <p>
        Each month, its games and its charge are on your billing page. There
        is no contract: to stop, press <strong>Stop paying</strong> there.
        Billing ends when the current month ends, and that month is charged
        only for the games played, as usual. Removing MatchTime from the
        group stops it straight away; the games already played that month
        are charged when the month ends.
      </p>
      <p>
        <strong>Tip:</strong> a game played costs the club at most {STANDARD_PER_GAME_MAX_LABEL}{" "}
        ({STANDARD_PRICE_LABEL}{" "}over four weeks), so with 10 players it&apos;s at most about{" "}
        {standardPerPlayerPerGameLabel(10)}{" "}a player per game. Add that to each player&apos;s match fee and
        the club fee is covered; a week you don&apos;t play costs nothing.
        Match fees are separate: collecting them through MatchTime is
        optional (see <a href="#payments">Payments</a>).
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="activities">2. Your weekly match</h2>

      <p>
        Each regular game is an <strong>activity</strong>, for example
        &quot;Tuesday 7-a-side&quot;. For each one you set:
      </p>
      <ul>
        <li>The format ({footballFormatsWords()}, or futsal), which sets the squad size</li>
        <li>Day, kickoff time and venue</li>
        <li>How many hours before kickoff sign-ups close, and how long the match lasts</li>
      </ul>
      <p>
        Upcoming matches are created for you automatically, so there&apos;s
        always a next match for players to say In to.
      </p>

      <h3>A smaller format for short weeks</h3>
      <p>
        If you usually play 7-a-side but drop to 5-a-side when numbers are
        short, set up both as activities. MatchTime will suggest the switch
        in its call for players, and DM you the day before if you&apos;re
        short (see below). You book the smaller pitch and switch the match
        yourself (see the next section).
      </p>

      <h3 id="min-players">How many you play with: 6, 7 or 8 a side</h3>
      <p>
        If your numbers change from week to week (say you play 7-a-side, but
        6-a-side when it&apos;s quiet and 8-a-side when lots turn up), set the
        fewest and the most players you play with. Both are even numbers, so
        the two sides are the same size. With 12 to 16 players you can play
        6, 7 or 8 a side.
      </p>
      <ul>
        <li>
          In <strong>Activities</strong>, edit the game and fill in{" "}
          <strong>Minimum players</strong> and <strong>Maximum players</strong>.
          The form shows what they allow. Leave both empty for the game&apos;s
          own size only.
        </li>
        <li>
          Or tag MatchTime in WhatsApp, in your admin group or the
          players&apos; group: <code>@Match Time we play with 12 to 16</code>,{" "}
          <code>@Match Time we can play with 12</code>, and{" "}
          <code>@Match Time back to full teams</code> to undo the minimum.
          Only an organiser or admin can change it.
        </li>
        <li>
          Below the minimum MatchTime warns you about low numbers and offers to
          cancel; above it, it doesn&apos;t. With a minimum set, the teams are
          made from that number up, one side a player short if needed (7
          against 6), balanced so the short side gets the stronger players.
        </li>
      </ul>

      <h3 id="switch-size">Making one game bigger or smaller</h3>
      <p>
        Any organiser can switch one game to another size inside those
        numbers, at any time before kick-off, whatever the squad count:
      </p>
      <ul>
        <li>
          Tag MatchTime: <code>@Match Time make it 8 a side</code> or{" "}
          <code>@Match Time 6 a side on Monday</code>. Or open the match,
          press <strong>Switch format</strong> and pick a size.
        </li>
        <li>
          Going up, the bench moves into the new places in bench order. Each
          of them gets a DM that they&apos;re in (and can reply OUT), and pays
          as they go for that game.
        </li>
        <li>
          Going down, the squad above the new size goes to the bench, the last
          to join first. In a monthly squad, pay as you go players go before
          any regular. Each is told by DM.
        </li>
        <li>
          MatchTime then posts the new list. Teams already made are cleared, so
          make them again.
        </li>
        <li>
          You can ask for several things in one message, for example{" "}
          <code>@Match Time make it 5 a side, then ask the pool for the places left</code>.
          MatchTime does them in the order you ask, each one after the one
          before it, so the pool is asked for the places left at the new size.
          It replies once, and if it can&apos;t do one of them it says which.
        </li>
        <li>
          When the squad is full and two are waiting on the bench, MatchTime
          suggests going up a size in the players&apos; group and names the
          organisers. Only an organiser&apos;s <strong>yes</strong>, as a reply
          to that message, switches it. It asks once for each size, and again
          only if the bench empties and fills up again. With one on the bench,
          the list says one more would make the next size.
        </li>
      </ul>

      <h3 id="no-squad-limit">No squad limit: everyone who says IN plays</h3>
      <p>
        If your pitch is big enough for anyone who turns up, switch on{" "}
        <strong>No squad limit</strong>. Everyone who says IN plays, however
        many there are: nobody goes on the bench and nobody is told the squad
        is full. Saying OUT just makes the squad smaller.
      </p>
      <ul>
        <li>
          In <strong>Settings</strong>, under <strong>Bench</strong>. Or tag
          MatchTime in WhatsApp, in your admin group or the players&apos;
          group: <code>@Match Time no limit on the squad</code>, and{" "}
          <code>@Match Time put the limit and the bench back</code> to switch
          it off. Only an organiser or admin can change it.
        </li>
        <li>
          There is no number a side: posts name the game without one (for
          example &quot;Football&quot;, not &quot;Football 7-a-side&quot;), and
          the teams are whoever is in, split into two even sides (15 players is
          8 against 7). MatchTime never suggests another size.
        </li>
        <li>
          The only number is the minimum (above, or{" "}
          <code>@Match Time we can play with 12</code>). Below it MatchTime asks
          for players by itself in the 17:00 post and the chases, and warns you
          the day before. At or above it, it asks for nobody by itself. You can
          still ask it to find more players at any time (for example{" "}
          <code>@Match Time find us more players</code>): it asks your partner
          clubs and the player pool, however many are already in.
        </li>
        <li>
          The week&apos;s list keeps the squad and pay as you go sections and
          ends with a line inviting anyone else to say IN, with your pay as you
          go price.
        </li>
        <li>
          Switching it on brings anyone waiting on the bench into the squad.
          Switching it off goes back to your game&apos;s own places: everyone
          already in stays in, and anyone who says IN after the squad is full
          goes on the bench.
        </li>
      </ul>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="schedule">3. Changing the schedule</h2>

      <p>
        Schedule changes are made on the dashboard. Open{" "}
        <strong>Admin</strong>{" "}in the menu; the tabs along the top take you to
        each screen. A game&apos;s day or time can also be changed by tagging
        MatchTime (see <a href="#move-game">Move a game</a> below).
      </p>

      <h3>Add or change your weekly game</h3>
      <ol>
        <li>Go to <strong>Admin</strong>, then the <strong>Activities</strong> tab.</li>
        <li>
          For a new game, press <strong>Create activity</strong>, fill in the
          name, sport, day, time, venue, sign-up deadline and match length,
          then press Create.
        </li>
        <li>
          To change a game, press <strong>Edit</strong> next to it, change the
          name, day, time or venue, then press <strong>Save changes</strong>.
        </li>
      </ol>
      <p>
        As you type a venue, MatchTime suggests real places. Pick yours from
        the list, or keep what you typed if your pitch is not listed. Venue
        names you type into the venue box are sent to Google to suggest
        places.
      </p>
      <p>
        <em>What the group is told:</em> Nothing is posted. A new day or time
        also moves the matches already made that are still to be played, with
        their sign-up deadline. A new day stays in the same week. A match that
        has started, was set to its own time by hand, or would move into
        another month keeps its date and time.
      </p>

      <h3 id="move-game">Move a game by tagging MatchTime</h3>
      <ul>
        <li>
          One game: tag MatchTime in your admin group or the players&apos;
          group, for example <code>@Match Time move Monday&apos;s game to 20:15</code>{" "}
          or <code>@Match Time next week&apos;s game is on Wednesday</code>. A
          new day stays in the same week. Its sign-up deadline moves with it.
        </li>
        <li>
          Every week: <code>@Match Time from now on we kick off at 20:15</code>{" "}
          or <code>@Match Time we play Tuesdays from now on</code>. This is
          the same change as editing the activity, so the matches already made
          move too, and MatchTime tells you any it left where they were, and
          why.
        </li>
        <li>
          If MatchTime can&apos;t tell which game you mean, it asks. Only an
          organiser or admin can move a game.
        </li>
        <li>
          It&apos;s quiet: MatchTime doesn&apos;t post the change in the
          players&apos; group, so let your players know.
        </li>
      </ul>

      <h3>Book a run of weeks</h3>
      <ol>
        <li>On the <strong>Block bookings</strong> tab, press <strong>New block booking</strong>.</li>
        <li>
          Pick the activity and the start date. The kickoff time defaults to
          the activity&apos;s; change it only if this booking is different.
        </li>
        <li>
          Under Block length, choose an end date or a number of matches (up
          to 60). Cost per match and notes are optional, for your own records.
        </li>
        <li>
          Press <strong>Preview dates</strong> and check the list. A date that
          already has a match is added to the block, not duplicated.
        </li>
        <li>Press <strong>Create block</strong>.</li>
      </ol>
      <p>
        <em>What the group is told:</em>{" "}Nothing is posted. MatchTime carries
        on announcing only the next match that&apos;s on.
      </p>

      <h3>Cancel or restore a range of dates</h3>
      <p>
        For a holiday, or weeks when the pitch isn&apos;t available. It works
        for any match, booked in a block or not.
      </p>
      <ol>
        <li>On the <strong>Block bookings</strong> tab, press <strong>Cancel or restore several matches</strong>.</li>
        <li>
          Set From and To (both dates included), choose{" "}
          <strong>Cancel matches</strong> or{" "}
          <strong>Restore cancelled matches</strong> under Action, then press{" "}
          <strong>Find matches</strong>.
        </li>
        <li>
          Untick any match you want to leave alone. Matches that already have
          players in show how many.
        </li>
        <li>
          When cancelling, tick <strong>Announce to the group</strong> if you
          want players told. Then press the button at the bottom to confirm.
        </li>
      </ol>
      <p>
        <em>What the group is told:</em>{" "}Nothing, unless you ticked Announce
        to the group. Then MatchTime posts one &quot;❌ Schedule update&quot;
        message listing the dates that are off. Restoring is always silent.
      </p>
      <p>
        Each block on the Block bookings tab also has{" "}
        <strong>Cancel remaining</strong> (every future match in that block,
        silently) and <strong>Restore cancelled</strong>.
      </p>

      <h3>No games until a date</h3>
      <p>
        For a winter break or a long holiday: every game of a weekly game up to
        and including the day you pick is cancelled, and MatchTime makes no new
        ones before it. Games start again on the first game day after it.
      </p>
      <ol>
        <li>
          In your admin group, tag MatchTime: &quot;@Match Time cancel all games
          until 11 January&quot; or &quot;@Match Time no football until
          February&quot;. A DM to MatchTime works too, and so does the
          players&apos; group if your club has no admin group.
        </li>
        <li>
          Or open <strong>Activities</strong>, pick the day under{" "}
          <strong>No games until</strong> on the game&apos;s row and press{" "}
          <strong>Cancel games</strong>.
        </li>
      </ol>
      <p>
        If the date isn&apos;t clear, or your club has more than one weekly game
        and you didn&apos;t say which, MatchTime asks. Only an owner or admin
        can do it.
      </p>
      <p>
        <em>What the group is told:</em>{" "}One message listing the dates that
        are off and the day games are back. Regulars of a monthly squad are
        credited for the games called off, the same as when you cancel one
        game.
      </p>
      <p>
        To end the break early, say &quot;@Match Time we&apos;re back from 4
        January&quot;, or press <strong>Back on now</strong> on the
        Activities page. The games the break called off from that day on come
        back; a game you cancelled on its own stays off.
      </p>

      <h3>Cancel one match</h3>
      <ol>
        <li>Open <strong>Matches</strong> in the menu and pick the match.</li>
        <li>
          Press <strong>Manage teams</strong>, or <strong>Generate teams</strong>{" "}
          if sign-ups have closed and the teams aren&apos;t made yet.
        </li>
        <li>
          Press <strong>Cancel match</strong>, check the details, then press
          Cancel match again to confirm.
        </li>
      </ol>
      <p>
        <em>What the group is told:</em>{" "}MatchTime posts
        &quot;❌ Match cancelled&quot; with the date and time, saying there
        aren&apos;t enough players this week. Reminders and DMs for that match stop, and
        there are no ratings or Man of the Match that week. Guests holding a
        place (from a partner club or the player pool) are not in the group, so
        each gets a short DM saying the game is cancelled.
      </p>
      <p>
        Before sign-ups close, the match page has no teams button. To cancel
        then, use Cancel or restore several matches with the same date in From and To.
      </p>

      <h3>Switch one match to a smaller format</h3>
      <p>The smaller format needs its own activity first (see above).</p>
      <ol>
        <li>Open <strong>Matches</strong> in the menu and pick the match.</li>
        <li>Press <strong>Switch format</strong>.</li>
        <li>
          Under <strong>Switch to</strong>, pick the smaller activity. The page
          shows how many players stay in and how many move to the bench (the
          earliest Ins keep their places).
        </li>
        <li>Press <strong>Confirm switch</strong>.</li>
      </ol>
      <p>
        <em>What the group is told:</em>{" "}MatchTime posts
        &quot;🔁 Match switched&quot; with the new format, who&apos;s playing and who&apos;s on
        the bench. If the smaller format kicks off at a different time, the
        match moves to that time and the post says so.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="players">4. Players</h2>

      <h3>Adding players</h3>
      <ol>
        <li>
          <strong>Add them yourself</strong> under <strong>Players</strong>:
          a name, and a phone number so they get DMs.
        </li>
        <li>
          <strong>They post in the group.</strong>{" "}Someone MatchTime
          doesn&apos;t know yet is added straight away (so their In
          isn&apos;t lost) and flagged <strong>NEW</strong> for you to check.
        </li>
        <li>
          <strong>A player brings a friend</strong>{" "}(&quot;my friend Ali is
          coming&quot;). MatchTime reacts ✉️ and DMs that player a friend
          link to forward. The friend is added only once they open it, fill
          in their details and send the WhatsApp code: then they are booked
          in (or on the bench if the squad is full), join the MatchTime
          player pool, and the group is told &quot;Ali Y. (Shane&apos;s
          friend) is in&quot;. The link works until kick-off. The friend pays
          like any guest, as a pay as you go player in a monthly squad, and
          can give the place back by WhatsApp or the button on their page.
          When an organiser or admin adds someone, they go straight on the
          list, with no link.
        </li>
        <li>
          <strong>You bring a guest.</strong>{" "}Share his WhatsApp contact
          with MatchTime and say he&apos;s playing, for example &quot;add him
          for tonight&quot;: in the players&apos; group, in your organisers&apos;
          group (tag MatchTime in the message after the contact) or in a
          private message to MatchTime. You can also write his name and
          number instead of sharing the contact. MatchTime adds him to that
          game as a guest (in the squad, or on the bench if it&apos;s full),
          replies to you once, and sends him one private message with the
          day, kick-off time, format, venue and address with a map link, and
          the fee if your club shows one. He can reply OUT if he can&apos;t
          make it, or ask MatchTime anything about the game. He isn&apos;t
          added to your WhatsApp group: you add him yourself once he has
          played. His number is never shown in the group.
        </li>
      </ol>

      <h3>Checking new players</h3>
      <p>
        New players show with a <strong>NEW</strong> badge and a banner at the
        top of the Players page. Press <strong>Confirm</strong>{" "}once
        you&apos;re happy, or <strong>Remove</strong>{" "}if they shouldn&apos;t be
        there. Removing someone keeps their past games and ratings but takes
        them off future matches. While anyone is waiting, you get one DM a day
        reminding you.
      </p>
      <p id="welcome-dm" data-testid="guide-welcome-dm">
        <strong>Their welcome message.</strong>{" "}The first time someone
        joins your players&apos; group, MatchTime sends them one private
        message about how the group works, in your club&apos;s language. It
        has a line for each feature you have switched on in Settings (In and
        Out, the bench, the list, teams, ratings and Man of the Match, match
        fees, bringing a friend, reminders) and nothing about the ones that
        are off, so changing a setting changes what the next new player
        reads. Each player gets it once per club. A player coming back after
        leaving, and organisers, don&apos;t get it, and nothing is sent for a
        join in your organisers&apos; group. A join between 22:00 and 08:00
        waits until 08:00. You still get your own message that they joined.
      </p>
      <p>
        A player you remove here won&apos;t be brought back into your games
        as a guest through the MatchTime player pool or a friend&apos;s link.
        Adding them back yourself undoes this.
      </p>
      <p>
        If the same person ends up on the list twice under different names,
        use <strong>Merge</strong>. You can also add nicknames, so
        &quot;Danny&quot; and &quot;Dan&quot; always mean the same player.
      </p>

      {isGuestGroupInviteEnabled() && (
        <>
          <h3 id="guest-joins-group">A guest who played wants to join your group</h3>
          <p data-testid="guide-guest-joins-group">
            A guest isn&apos;t in your WhatsApp group. The morning after a game
            he played, MatchTime asks him whether he&apos;d like to join it
            (if he says not now, it asks again after his next game with you,
            three times at most). If he says yes, MatchTime asks you first, in your admin group
            or by DM: say <code>@Match Time YES</code>{" "}in the admin group, or
            if it asked you by DM just reply yes or no, or tap{" "}
            <strong>Send the invite link</strong>{" "}on his card on the{" "}
            <strong>Guests</strong>{" "}page (or <strong>Not now</strong>). Only
            when you both say yes does he get the group&apos;s invite link. If
            MatchTime isn&apos;t an admin of the group and no link is saved in
            Settings, you get his number to add him yourselves. If you say no,
            or don&apos;t answer, he isn&apos;t told anything. Once he joins,
            he&apos;s an ordinary player of your club.
          </p>
        </>
      )}

      <h3>Starting ratings</h3>
      <p>
        Give each player a starting rating from 1 to 10 so the first teams
        are fair:
      </p>
      <ul>
        <li><strong>9</strong>: carries a team</li>
        <li><strong>7 or 8</strong>: strong regular</li>
        <li><strong>5 or 6</strong>: steady contributor</li>
        <li><strong>3 or 4</strong>: still learning</li>
      </ul>
      <p>
        A player you haven&apos;t rated starts at <strong>6</strong>, a
        medium player, so you only need to move the ones who are better or
        still learning.
      </p>
      <p id="carried-seed">
        A player who joins with ratings at other MatchTime clubs starts at his
        average there instead, exactly as it is (a 6.42 stays 6.42, it is
        not rounded), so a regular from another group is placed sensibly
        from his first game. You only see the number in his box, never
        where it came from, and you can change it like any other. A
        starting rating you have already set is never replaced.
      </p>
      <p>
        A starting rating can be a whole number or a decimal, such as 7 or
        6.5. Teams are balanced on the exact number, and leaving a box as it
        is never changes it.
      </p>
      <p>
        As team-mates rate each other after games, their ratings take over
        from yours. Players never see the starting rating you gave them; they
        only see what team-mates have said.
      </p>

      <h3>Positions and phones</h3>
      <p>
        Set each player&apos;s positions per activity under{" "}
        <strong>Players</strong>, or players can set their own on their
        profile. A phone number is what lets MatchTime DM someone their
        rating link, bench offers and reminders. Without one they can still
        say In and Out in the group.
      </p>

      <h3>More admins</h3>
      <p>
        Change anyone&apos;s role from Player to Admin on the Players page.
        Admins can use the dashboard and get the organiser DMs.
      </p>

      <h3 id="partner-clubs">Short of players? Partner clubs</h3>
      <p>
        Partner clubs lend each other players. Find clubs near you and send
        a request on your Settings page. Once you&apos;re paired, an organiser
        can ask partner clubs and the player pool for players, together or
        separately, on WhatsApp (for example{" "}
        <code>@Match Time find players from partner clubs for Thursday</code>)
        or on the match page. MatchTime never asks by itself. Players who
        answer go on your bench as guests. A guest isn&apos;t in your group, so
        he doesn&apos;t see your match-day posts: MatchTime DMs each guest who
        is in a reminder with the time, the venue, his team once the teams are
        out, and the fee, when one is set. It goes at 17:00 on match day (the
        evening before for a game before 18:00), or later if the club has
        quiet hours then. He also gets the team sheet by DM when the teams
        are made and whenever they change before kickoff, a DM if the kickoff
        time or the format changes, the kit reminder
        when your club sends one, and the rating request after the game.
        When a partner club is short, its
        ask can be posted in your group, and your players can answer it by
        replying <code>IN</code>{" "}to that post or tapping its link. MatchTime
        confirms with them by DM, so your group stays quiet. An{" "}
        <code>IN</code>{" "}that isn&apos;t a reply to the ask is still for your
        own game.
      </p>

      <h3 id="player-pool">Short of players? The player pool</h3>
      <p>
        The MatchTime player pool is players near you who have signed up to
        get more games. Switch on <strong>Player pool</strong> in Settings,
        then an organiser can ask for players on the match page or by tagging
        MatchTime (for example{" "}
        <code>@Match Time ask the player pool for 2 players</code>), with
        your partner clubs or on its own. Pool players decide each time and
        play as guests, and get the same DMs. Your own players can join the pool too, to get games
        elsewhere.
      </p>
      <p>
        A pool player can also ask MatchTime privately for a place in one of
        your games. If you haven&apos;t asked the pool for that game,
        MatchTime messages your organisers first, with the player&apos;s
        first name, how far away they are and the formats they play, and
        offers the place only if one of you says yes. No answer by your
        cut-off counts as no.
      </p>
      {isPoolNearMissEnabled() && (
        <p data-testid="guide-pool-further">
          If players within their own travel distance can&apos;t fill your
          places, MatchTime also asks players a little further away, up to{" "}
          {POOL_NEAR_MISS_MAX_MILES} miles from your pitch, as a question that
          says how far it is. They go after the nearby players have had their
          chance, and the match page counts them apart (for example{" "}
          <em>Asked 2 nearby players and 3 a little further</em>).
        </p>
      )}

      <h3 id="monthly-list">Monthly squad: starting the month from your list</h3>
      <p>
        If your club runs a monthly squad, post the month&apos;s list in the
        group as you always do. MatchTime says nothing in the group and DMs
        you what it read. Players who joined the group before MatchTime
        often have no name with it yet, only a phone number, so a name on
        your list may match nobody. The DM then lists those names and the
        members it has no name for, numbered and shown by phone (only to
        you). Tell it who is who in your own words, for example
        &quot;Craig is 3&quot;, or pick each one on the{" "}
        <strong>Months</strong>{" "}page. They go on the month with what your
        list says (paid, &quot;4 only&quot;, pay as you go), and MatchTime
        knows them by that name from then on, on the rate page and the team
        sheet too. Reply yes and the month starts.
      </p>
      <h3 id="monthly-add">Monthly squad: adding a regular in the middle of the month</h3>
      <p>
        To add somebody to a month that is already running, post the
        month&apos;s list in the group again with his name on it (for example{" "}
        <code>14. Tom (paid)</code>), or tag MatchTime in the group, in the
        organisers&apos; group or by DM, in your own words, for example{" "}
        <code>@Match Time add Tom to the November list, he&apos;s paid</code>.
        He becomes a regular of the month, as &quot;Add a player&quot; on the{" "}
        <strong>Months</strong>{" "}page does, with what you wrote (paid,
        &quot;4 only&quot;, pay as you go), and he is on the next game&apos;s
        squad. Only an organiser can add somebody this way: a player who
        tries is told to ask an organiser.
      </p>
      <p>
        Once the month has started, a new regular covers either the whole
        month or the games left, and you choose which. On
        the <strong>Months</strong>{" "}page, &quot;Add a player&quot; asks before
        you add him. The choice records no payment: record what he paid on its own, as in WhatsApp. The whole month counts only the games that are on: a
        week called off is credited to him as to everyone on the whole
        month. In the organisers&apos; group, say it in your own words,
        for example{" "}
        <code>@Match Time add Tom to the November list, he&apos;s paid the whole month</code>
        ; if you don&apos;t, MatchTime adds him for the games left and asks
        &quot;Whole month, or just the games left?&quot;, and your tagged
        answer settles it. To change it later, use <strong>Covers</strong>{" "}
        beside his games on the <strong>Months</strong>{" "}page, or tag
        MatchTime in the organisers&apos; group, for example{" "}
        <code>@Match Time Dan covers the whole month</code>. When the month
        has a price, or he has paid or says he has, MatchTime first says what the change does to his money and makes it when you say{" "}
        <code>@Match Time YES</code>. It goes up to the
        whole month and never below the games he has played since he joined,
        the weeks called off he was credited for, and the games left (a
        player on the list you started the month from covers every game the
        month had when you started it, and a week called off since is
        credited back to him; taken off and added back, he covers from when he is back), and what he owes follows. The
        games he already paid as pay as you go are never counted again. The games are
        counted as played: &quot;4 of 4&quot; after a week is called off
        means every game that is on. MatchTime never confirms a
        payment for you. Players added any other way (your list posted
        again, a tag in the players&apos; group, a DM) are added for the
        games left, and MatchTime tells you so and how to change it.
      </p>
      <p>
        Correcting what a player covers before the month has a price changes
        nothing he owes. Once it has a price, what he paid, or says he paid,
        stays as it was: raise him and the <strong>Months</strong>{" "}page shows
        the extra as owed; lower him and it shows the difference as money to
        give back. MatchTime&apos;s reply says so too. Changing what a player
        covers never marks him as paid.
      </p>
      <p>
        If MatchTime doesn&apos;t know the name, it adds him as a new player
        with no phone number and DMs you the members it has no name for,
        numbered and shown by phone (only to you). Tell it which one he is,
        for example &quot;Zak is 3&quot;, and the two become one player with
        that member&apos;s number. If the name could be one of those members
        (he posts under that name in the group), MatchTime adds nobody until
        you say which one he is.
      </p>
      <p>
        Once the month is running, MatchTime posts the week&apos;s list in the
        group the morning after each game, for the next one, again whenever
        the squad changes, and on match morning unless the group has already
        had its morning message about the game (for example the call for
        players when places are open). It lists the squad by first name, tells the
        regulars they are in with no need to say anything, then shows who
        can&apos;t play, the bench, and the pay as you go places still open
        with your price.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="match-lifecycle">5. What happens each week</h2>

      <p>
        The steps follow your match day, so this works the same whether you
        play on a Tuesday night or a Sunday morning. Anything tagged{" "}
        <strong>@Match Time</strong> is answered straight away, whenever it
        comes in.
      </p>

      <h3>In the days before</h3>
      <ul>
        <li>
          Players say In or Out. When the squad is full, late Ins go on the
          bench.
        </li>
        <li>
          <strong>Every day at 17:00</strong>{" "}MatchTime posts the squad so far,
          with a call for players if you&apos;re short. Once the squad is
          full it keeps posting the squad and the bench, and asks for
          benchers, until there are 3 on the bench. Then it stops, and
          starts again by itself if someone drops out or the bench falls
          below 3. A monthly squad gets the month&apos;s list, with the
          places open for pay as you go players.
        </li>
        <li>
          If a confirmed player drops and there&apos;s a bench, the first
          player on the bench moves up straight away. MatchTime tells the
          group who moved up and DMs him; if he can&apos;t make it he replies{" "}
          <code>OUT</code> and the next one moves up. When the organisers
          pick who plays, they are asked instead.
        </li>
        <li>
          Anyone who said maybe gets a DM a day before kickoff asking if
          they&apos;re in or out.
        </li>
        <li>
          Short of players? As an admin, ask it:{" "}
          <code>@Match Time we need 2 more, invite the recent players</code>.
          It DMs people who played in your last few matches but haven&apos;t
          replied yet, and follows up once if they don&apos;t answer.
        </li>
        <li id="dm-tagged">
          Someone tagged a few people to ask if they can play? Reply to that
          message with <code>@Match Time DM them</code>, or say{" "}
          <code>@Match Time DM the people above</code>, in the group or in
          your admin group. MatchTime DMs each of them the usual invite for
          the next game, with the day, time and places left. You don&apos;t
          have to say what to send. It only messages numbers it already
          knows, up to 10 at a time, and skips anyone who has already
          answered, already had the invite, or turned invites off. It tells
          you in the group who it couldn&apos;t message.
        </li>
      </ul>

      <h3>The day before</h3>
      <ul>
        <li>
          <strong>Around 10:00</strong>, if you&apos;re short and you have a
          smaller format set up, you get a DM suggesting the switch.
        </li>
        <li>
          <strong>Around 18:00</strong>, if you&apos;re below the minimum to
          play at all, you get a DM suggesting you cancel.
        </li>
      </ul>

      <h3>Match day</h3>
      <ul>
        <li>
          If you&apos;re still short, more calls for players go out on match
          morning and in the last few hours before kickoff. They stop the
          moment the squad is full.
        </li>
        <li>
          Teams are made when anyone asks:{" "}
          <code>@Match Time generate the teams</code>. You can also generate
          them from the dashboard.
        </li>
        <li>
          About 2 hours before kickoff, a reminder to bring goalie
          gloves, a ball and spare bibs.
        </li>
      </ul>

      <h3>After the match</h3>
      <ul>
        <li>
          About an hour after the end, MatchTime asks for the score. Anyone who
          played, or an admin, can post it (<code>7-3</code>,{" "}
          <code>we won 5-4</code>, <code>bibs 9, no bibs 4</code>). They can
          call the teams whatever the club calls them; when a name like
          &quot;bibs&quot; is used, MatchTime asks once per game which team it
          was, and says what it was last time. Name the teams in the settings
          (for example Bibs and No bibs) and it never needs to ask.
        </li>
        <li>
          From <strong>08:00 the next morning</strong>, everyone who played
          gets a personal rating link by DM, then a reminder at 18:00 each day
          for up to 5 days until they&apos;ve rated.
        </li>
        <li>
          <strong>Man of the Match</strong> is announced in the group as soon
          as everyone has voted (between 09:00 and 21:00), or from day 5 at the
          latest.
        </li>
        <li>
          Want to know who hasn&apos;t rated yet? It&apos;s on your dashboard,
          or ask <code>@Match Time who hasn&apos;t rated?</code>
        </li>
      </ul>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="team-balancing">6. How teams are picked</h2>

      <p>
        MatchTime uses each player&apos;s rating at your club: your starting
        rating at first, then more and more the ratings team-mates give after
        each game. It also takes a quick look at the week&apos;s chat for
        anything that matters tonight (someone carrying a knock, say) and
        nudges ratings a little. Then it splits the squad into two sides with
        the closest total rating, keeping positions like goalkeepers spread
        evenly where it can.
      </p>
      <p>
        Only confirmed players are included. To count in someone who has
        already replied for this match, ask{" "}
        <code>@Match Time generate the teams including Dan</code>.
      </p>

      <h3>Changing the teams</h3>
      <p>
        From the match page, choose <strong>Manage teams</strong> to swap two
        players, move someone to the other side, swap colours, add or remove
        players, or bring someone up from the bench. In the group,{" "}
        <code>@Match Time swap Dan with Leo</code> and{" "}
        <code>@Match Time swap the colours</code> work too.
      </p>
      <p>
        To keep two players apart, or together, say so with the request (
        <code>@Match Time generate the teams, keep Dan and Leo apart</code>)
        or on teams already out (<code>@Match Time keep Dan and Leo apart</code>
        , which makes the fewest swaps). The balancer treats it as a rule, still
        balances the ratings around it, and says in its reply if a request
        can&apos;t be met.
      </p>
      <p>
        If someone drops after the teams are out, whoever replaces them (a
        bench player who claims the spot, or &quot;Sam is replacing
        Joe&quot;) goes straight into the same team, so you don&apos;t have to
        redo them. Someone who joins after the teams are out with no place
        to take is listed under &quot;Not on a team yet&quot; wherever the
        teams are shown, and the group is told once. MatchTime doesn&apos;t
        remake the teams by itself: tag it with{" "}
        <code>@Match Time remake the teams</code> to include them.
      </p>
      <p>
        On match day after kickoff, a team change you tag MatchTime with in
        your admin group (a swap, a move, or{" "}
        <code>@Match Time put Ben in for Sam</code>) fixes the game just
        played, so ratings and Man of the Match count the right players.
        Nothing is posted in the players&apos; group.
      </p>
      <p>
        Do your organisers announce the teams and make them yourselves? Post
        them in your admin group as you always do, one list for each side,
        no tag needed, within two days of the game. MatchTime quietly uses
        them as that game&apos;s teams, final, so ratings and Man of the Match follow
        your teams. It doesn&apos;t reply to that message or post anything
        about it. If a player drops out later, your admin group gets the
        usual note of what changed in the teams. If it can&apos;t tell who a
        name is, or someone in the squad is left out, it leaves the teams as
        they were. Post them again and the new teams replace the old ones.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="scores-ratings">7. Scores, ratings and Man of the Match</h2>

      <ul>
        <li>
          Each player rates everyone else who played, from 1 to 10, and picks
          one Man of the Match.
        </li>
        <li>
          Every score also moves a separate results-based ranking, where a big
          win counts for more than a narrow one. Players see it on the
          leaderboard; it isn&apos;t used to pick teams.
        </li>
        <li>
          A wrong score can be corrected from the team page for that match.
        </li>
      </ul>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="payments">8. Payments (optional)</h2>
      <p>
        Switch on <strong>Collect match fees</strong>{" "}in Settings, choose who
        collects the money and connect their bank. After each game players
        get a pay link: card, Apple Pay, Google Pay or pay by bank. Players
        who haven&apos;t paid are reminded by DM. Players can also choose to
        pay the collector directly, and the collector confirms it.
      </p>
      <p>
        Players pay the card or bank fee on top, so the collector receives
        the full match fee. Collecting cash instead? Just leave payments off:
        then MatchTime sends nobody anything about payments, no reminders and
        no lists of who has paid.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="quiet-hours">9. Quiet hours</h2>
      <p>
        During quiet hours MatchTime holds the messages it sends on its own,
        such as bench offers and admin messages, and sends them when quiet
        hours end. Its replies to a message someone has just sent it never
        wait, nor do a match's pay links (they go out as soon as the money
        collector confirms the amount), nor posts with their own time, like
        the 17:00 update. The times are London time.
      </p>
      <p>
        A new club starts with quiet hours off, so nothing waits. To switch
        them on, change the times or switch them off again:
      </p>
      <ul>
        <li>
          In <strong>Settings</strong>, under <strong>Quiet hours</strong>.
          Switched on, they run from 23:00 to 09:00 until you change the
          times.
        </li>
        <li>
          Or tag MatchTime in WhatsApp, in your admin group or the
          players&apos; group:{" "}
          <code>@Match Time turn on quiet hours from 23:00 to 09:00</code> or{" "}
          <code>@Match Time turn off quiet hours</code>. Only an organiser or
          admin can change them.
        </li>
      </ul>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="admin-dms">10. DMs you&apos;ll get as an admin</h2>

      <ul>
        <li>
          <strong>New players to check</strong>: once a day while anyone is
          waiting.
        </li>
        <li>
          <strong>Switch format</strong>: the day before, around 10:00, when
          you&apos;re short and a smaller format is set up.
        </li>
        <li>
          <strong>Cancel</strong>: the day before, around 18:00, when numbers
          are below the fewest you can play with: two full sides of your
          smallest format, or the minimum you set (see{" "}
          <a href="#min-players">How many you play with</a>).
        </li>
      </ul>
      <p>
        Each DM has a link that signs you straight in and opens the right
        page. Links are valid for
        48 hours.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="corrections">11. Fixing things</h2>

      <h3>Someone&apos;s attendance is wrong</h3>
      <p>
        Open the match. You can add a player, take someone out, or move
        someone up from the bench.
      </p>
      <p>
        Or tag MatchTime in your admin group: <code>@Match Time swap Tom for
        Ben</code>{" "}brings Ben up from the bench and puts Tom on it. If you say
        Tom can&apos;t play, he is taken out instead.
      </p>

      <h3>A message wasn&apos;t understood</h3>
      <p>
        If someone said In or Out and MatchTime couldn&apos;t tell who they
        meant, it appears under <strong>Unresolved</strong>. Link it to the
        right player once and that name is remembered from then on.
      </p>

      {/* ───────────────────────────────────────────────── */}
      <h2 id="faq">12. FAQ</h2>

      <h3>How do I get MatchTime into my group?</h3>
      <p>
        Sign up and create your club, and we&apos;ll help you add MatchTime to
        your WhatsApp group, {CONNECT_HOW_LONG}. Questions? Email{" "}
        <a href="mailto:hello@matchtime.ai">hello@matchtime.ai</a>.
      </p>

      <h3>Does MatchTime reply to everything?</h3>
      <p>
        No. In the players&apos; group it acts on In and Out without a tag,
        whether a player means themselves or a teammate (and on a player saying
        a friend is coming). You and your admins can also move a player to
        the bench without tagging it. Anything else needs a message that
        tags <strong>@Match Time</strong>. In your admin group it acts only on
        messages that tag it, with one quiet exception: when your organisers
        announce the teams, the two teams you post there become the teams. To tag it, type @ and pick Match Time from the
        list. Typing the name or replying to MatchTime is not enough. The
        rest of the chat is left alone.
      </p>

      <h3>What if I ask MatchTime something it has no set answer for?</h3>
      <p>
        Tag it and ask in your own words, in either group, for example{" "}
        <code>@Match Time who are the regulars based on what you know?</code>.
        It answers from what it knows about your club: the next match, the
        squad and the bench, your settings, the stats and the recent chat. A
        suggestion is given as a suggestion, and it says plainly when it
        doesn&apos;t know (the weather, for one). Asking never changes the
        squad, the teams, a setting or a payment. In the players&apos; group it
        never names the squad when your organisers post the list.
      </p>

      {picturesOn && (
        <>
          <h3>Does MatchTime read pictures?</h3>
          <p>
            Only pictures that look like they are about the game: ones posted
            by a club owner or admin, and ones captioned like a list, the teams
            or a result. It reads the names, date, time and venue on a poster
            or team sheet as if they had been typed, then the picture is
            discarded. Only that text is kept, the same as a typed message.
            Memes and photos from players are not read.
          </p>
        </>
      )}

      <h3>Can I run two games from one group?</h3>
      <p>
        MatchTime handles one weekly game per WhatsApp group. If you run a
        second game, give it its own group.
      </p>

      <h3>Can players turn off DMs?</h3>
      <p>
        Yes. A player can DM MatchTime <code>stop</code> to turn off
        everything except payment messages, or <code>stop ratings</code> for
        just the rating links. <code>start messages</code> turns them back on.
      </p>

      <h3>How do I stop using it?</h3>
      <p>
        Remove MatchTime from your WhatsApp group. Your matches, ratings and
        stats stay on the dashboard.
      </p>
    </>
  );
}
