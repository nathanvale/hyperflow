---- MODULE ChromeSlot ----
EXTENDS FiniteSets, TLC

W == {"a1", "a2", "b1"}
Profiles == {"A", "B"}
None == "none"
Owner(w) == IF w = "b1" THEN "B" ELSE "A"
Other(p) == IF p = "A" THEN "B" ELSE "A"
WinsOf(p) == {w \in W : Owner(w) = p}

VARIABLES running, hidden, open, mini, front, cycProf, seen, lastIn, lastProf, note, quiet
vars == <<running, hidden, open, mini, front, cycProf, seen, lastIn, lastProf, note, quiet>>

Vis(p) == {w \in open \ mini : Owner(w) = p}
Mins(p) == {w \in mini : Owner(w) = p}
OpenIn(p) == {w \in open : Owner(w) = p}

Quiet == [kind |-> "you", wasFront |-> FALSE, fromVis |-> 0, unseenEmpty |-> FALSE,
          targetHadVis |-> FALSE, targetHadAny |-> FALSE, chromeHadAny |-> FALSE,
          rememberedVisible |-> FALSE, landedRemembered |-> FALSE, wasHidden |-> FALSE,
          wantedProfile |-> None]

Land(w) == /\ front' = w
           /\ lastIn' = [lastIn EXCEPT ![Owner(w)] = w]
           /\ lastProf' = Owner(w)

Target(p) == IF lastIn[p] \in Vis(p) THEN lastIn[p] ELSE CHOOSE w \in Vis(p) : TRUE

Facts(q, wf) == [Quiet EXCEPT !.wasFront = wf, !.targetHadVis = (Vis(q) # {}),
                 !.targetHadAny = (OpenIn(q) # {}), !.chromeHadAny = (open # {}),
                 !.rememberedVisible = (lastIn[q] \in Vis(q)), !.wasHidden = hidden]

EnterProfile(q, mk, kVis) ==
  /\ cycProf' = q
  /\ hidden' = FALSE
  /\ IF Vis(q) # {}
       THEN LET t == Target(q) IN
              /\ Land(t) /\ seen' = {t} /\ open' = open /\ mini' = mini
              /\ note' = [mk EXCEPT !.kind = kVis, !.landedRemembered = (t = lastIn[q])]
     ELSE IF Mins(q) # {}
       THEN LET t == CHOOSE w \in Mins(q) : TRUE IN
              /\ Land(t) /\ seen' = {t} /\ open' = open /\ mini' = mini \ {t}
              /\ note' = [mk EXCEPT !.kind = "restore"]
     ELSE LET t == CHOOSE w \in WinsOf(q) : TRUE IN
              /\ Land(t) /\ seen' = {t} /\ open' = open \cup {t} /\ mini' = mini
              /\ note' = [mk EXCEPT !.kind = "open"]

ForwardProfile ==
  IF open \ mini # {}
    THEN IF lastProf # None /\ Vis(lastProf) # {} THEN lastProf
         ELSE Owner(CHOOSE w \in open \ mini : TRUE)
  ELSE IF mini # {}
    THEN IF lastProf # None /\ Mins(lastProf) # {} THEN lastProf
         ELSE Owner(CHOOSE w \in mini : TRUE)
  ELSE IF lastProf # None THEN lastProf ELSE "A"

LaunchProfile == IF lastProf # None THEN lastProf ELSE "A"

YouLaunchChrome ==
  /\ ~running
  /\ UNCHANGED quiet
  /\ LET q == LaunchProfile
          t == CHOOSE w \in WinsOf(q) : TRUE
     IN /\ running' = TRUE /\ hidden' = FALSE /\ cycProf' = q
        /\ Land(t) /\ seen' = {t} /\ open' = {t} /\ mini' = {}
        /\ note' = [Quiet EXCEPT !.kind = "launch", !.wantedProfile = q]

YouPress ==
  /\ running
  /\ UNCHANGED quiet
  /\ running' = TRUE
  /\ IF front # None
       THEN LET p == Owner(front)
                s == IF cycProf = p THEN seen \cup {front} ELSE {front}
                u == Vis(p) \ s
            IN IF u # {}
                 THEN LET t == CHOOSE w \in u : TRUE IN
                        /\ Land(t) /\ seen' = s \cup {t} /\ cycProf' = p
                        /\ open' = open /\ mini' = mini /\ hidden' = FALSE
                        /\ note' = [Quiet EXCEPT !.kind = "next", !.wasFront = TRUE,
                                    !.fromVis = Cardinality(Vis(p)), !.unseenEmpty = FALSE]
                 ELSE EnterProfile(Other(p),
                        [Facts(Other(p), TRUE) EXCEPT !.fromVis = Cardinality(Vis(p)), !.unseenEmpty = TRUE],
                        "switch")
       ELSE EnterProfile(ForwardProfile, Facts(ForwardProfile, FALSE), "forward")

YouCloseAWindow ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ \E w \in open :
       /\ open' = open \ {w} /\ mini' = mini \ {w}
       /\ front' = IF front = w THEN None ELSE front
  /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, cycProf, seen, lastIn, lastProf>>

YouMinimiseAWindow ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ \E w \in open \ mini :
       /\ mini' = mini \cup {w}
       /\ front' = IF front = w THEN None ELSE front
  /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, open, cycProf, seen, lastIn, lastProf>>

YouSwitchToAnotherApp ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ front # None /\ front' = None /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, open, mini, cycProf, seen, lastIn, lastProf>>

YouHideChrome ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ running /\ ~hidden /\ open # {}
  /\ hidden' = TRUE /\ front' = None /\ note' = Quiet
  /\ UNCHANGED <<running, open, mini, cycProf, seen, lastIn, lastProf>>

YouPause ==
  /\ UNCHANGED quiet
  /\ cycProf # None /\ cycProf' = None /\ seen' = {} /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, open, mini, front, lastIn, lastProf>>

YouQuitChrome ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ running /\ running' = FALSE /\ hidden' = FALSE /\ open' = {} /\ mini' = {}
  /\ front' = None /\ cycProf' = None /\ seen' = {} /\ note' = Quiet
  /\ UNCHANGED <<lastIn, lastProf>>

YouOpenAWindow ==
  /\ ~quiet /\ UNCHANGED quiet
  /\ running /\ ~hidden
  /\ \E w \in W \ open :
       /\ open' = open \cup {w}
       /\ Land(w)
  /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, mini, cycProf, seen>>

Init ==
  /\ quiet = FALSE
  /\ running = FALSE /\ hidden = FALSE /\ open = {} /\ mini = {} /\ front = None
  /\ cycProf = None /\ seen = {} /\ lastIn = [p \in Profiles |-> None] /\ lastProf = None
  /\ note = Quiet

YouOnlyPressFromNowOn == ~quiet /\ quiet' = TRUE /\ note' = Quiet
  /\ UNCHANGED <<running, hidden, open, mini, front, cycProf, seen, lastIn, lastProf>>

Next ==
  \/ YouOnlyPressFromNowOn
  \/ YouLaunchChrome \/ YouPress \/ YouCloseAWindow \/ YouMinimiseAWindow
  \/ YouSwitchToAnotherApp \/ YouHideChrome \/ YouQuitChrome \/ YouOpenAWindow

Spec == Init /\ [][Next]_vars /\ WF_vars(YouPress \/ YouLaunchChrome)

EveryShowingWindowGetsVisited == \A w \in W : (quiet /\ w \in open \ mini) ~> (front = w)

PressKinds == {"launch", "next", "switch", "forward", "restore", "open"}
LeavingKinds == {"switch", "restore", "open"}

PressAlwaysLandsOnAWindow == note.kind \in PressKinds => (front \in open \ mini /\ ~hidden)
LeavesAProfileOnlyAfterVisitingAllItsWindows == (note.wasFront /\ note.kind \in LeavingKinds) => note.unseenEmpty
AOneWindowProfileMovesOn == (note.wasFront /\ note.fromVis = 1) => note.kind \in LeavingKinds
OpensANewWindowOnlyForAProfileWithNone == note.kind = "open" => ~note.targetHadAny
RestoresAMinimisedWindowOnlyWhenNoneIsVisible == note.kind = "restore" => ~note.targetHadVis
BringsYouBackToTheWindowYouLeft == (note.kind \in {"switch", "forward"} /\ note.rememberedVisible) => note.landedRemembered
NeverOpensANewWindowWhileChromeHasOne == (~note.wasFront /\ note.kind = "open") => ~note.chromeHadAny
ReopensChromeInYourLastProfile == note.kind = "launch" => Owner(front) = note.wantedProfile

ChartView == <<running, hidden, open, mini, front, IF front = None THEN {} ELSE (IF cycProf = Owner(front) THEN seen \cup {front} ELSE {front})>>
====
