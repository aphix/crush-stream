#!/usr/bin/env node
/**
 * Structural checks for `src/` (rules in `docs/ARCHITECTURE.md`). Each check prints one count;
 * a non-zero count is a defect to fix, never a baseline to allow. Exit 1 when any count is non-zero.
 *
 *   node scripts/check-boundaries.mjs            counts only
 *   node scripts/check-boundaries.mjs --list     every violation, one per line
 *   node scripts/check-boundaries.mjs --ratchet  exit 1 only when a count rises above its cap in
 *                                                scripts/boundary-caps.json (a missing cap is 0)
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const LIST = process.argv.includes("--list");
const CAPS = process.argv.includes("--ratchet") ? JSON.parse(readFileSync(path.join(ROOT, "scripts/boundary-caps.json"), "utf8")) : null;

// Bounded contexts, lowest layer first: one folder each under src/game/. A production file may import its own
// context or a context on a strictly lower layer. `platform` (src/lib) is importable only by the contexts in
// PLATFORM_USERS. A new file goes into its context's folder; a new context is a new folder here and in the DAG.
const CONTEXTS = [
  ["kernel", 0, ["src/game/kernel/"]],
  ["world", 1, ["src/game/world/"]],
  ["deform", 2, ["src/game/deform/"]],
  ["vehicle", 3, ["src/game/vehicle/"]],
  ["contact", 4, ["src/game/contact/"]],
  ["scenes", 5, ["src/game/scenes/"]],
  ["ai", 6, ["src/game/ai/"]],
  ["match", 7, ["src/game/match/"]],
  ["present", 8, ["src/game/present/"]],
  ["net", 8, ["src/game/net/"]],
  // The HUD store is the read model of the whole sim and its presentation settings, so it sits above both.
  ["hud", 9, ["src/game/hud/"]],
  ["engine", 10, ["src/game/engine/"]],
  ["ui", 11, ["src/components/", "src/routes/", "src/router.tsx"]],
  ["platform", -1, ["src/lib/"]],
];
const PLATFORM_USERS = new Set(["net", "ui", "platform"]);
// Contexts that hold rules, data or decisions and never build scene-graph objects.
const SCENE_FREE = new Set(["kernel", "world", "ai", "match", "hud", "net"]);
const SCENE_GRAPH = /^(Mesh|InstancedMesh|SkinnedMesh|Object3D|Scene|Group|Line|LineSegments|LineLoop|Points|Sprite|\w+Material|\w*Geometry|\w+Light|\w*Texture|\w*Camera|WebGLRenderer|WebGLRenderTarget|\w+Helper)$/;
// Per-frame entry points (the frame flow in docs/ARCHITECTURE.md) and the per-pair/per-slice
// queries they call. Their bodies allocate nothing.
const HOT = {
  "src/game/present/feed-signs/feed-sign-art.ts": ["update", "lightLamp"],
  "src/game/engine/engine-input.ts": ["footResetDue"],
  "src/game/hud/senses-layout.ts": ["yieldsTo", "pickSensed", "lay", "sort", "stand", "findRoom", "covered", "take"],
  "src/game/hud/city-markers.ts": ["read"],
  "src/game/engine/engine-openworld-map.ts": ["view", "viewEye", "clipNow", "companyChanged"],
  "src/game/vehicle/cage-kernel.ts": ["rasteriseInKernel", "planFieldInKernel"],
  "src/game/present/proxy-kernel.ts": ["leavesInKernel"],
  "src/game/net/body-codec.ts": ["clearBodyFrame", "addBodyRecord", "addHidden", "writeBodyFrame", "readBodyFrame", "copyBodyFrame", "writeFoot", "readFoot", "recordBytes", "recordIsSound", "packArms", "heldOfArms", "shotsOfArms"],
  "src/game/net/body-wire.ts": ["send", "take", "sendFoot", "takeFoot"],
  "src/game/engine/openworld-players.ts": ["clearRows", "standIn", "hearFoot", "step", "strike", "stagger", "writeRecords", "feed", "away", "obey", "footOut", "sightOf", "refreshLooks", "lookHash", "placeOf", "setOwnWeapon", "noteShot", "noteSip", "harm", "says", "seatFree", "readArms", "holdAt", "seenSpeedOf", "anyAbove"],
  "src/game/engine/openworld-doings.ts": ["frame", "forget", "hold", "act", "begin", "letGo", "spotOf", "veil", "unveil", "fits", "takes", "handOn", "yawOf", "facesInto", "likesHand", "leaps", "carryOn", "hang"],
  "src/game/engine/engine-onfoot-climb.ts": ["step", "landing", "inShaft", "skipShaft", "stepAlong", "add"],
  "src/game/present/roof-floors.ts": ["update"],
  "src/game/present/roof-works.ts": ["update"],
  "src/game/present/roof-range-art.ts": ["update"],
  "src/game/present/golf-ball-art.ts": ["update", "drawCracks"],
  "src/game/engine/openworld-golf-hits.ts": ["meet", "meetSomebody", "meetCar"],
  "src/game/engine/openworld-golf.ts": ["frame", "hearHeads", "advance", "fly", "offWall", "offLevel", "straighten", "isHeard", "lands"],
  "src/game/engine/openworld-golf-heads.ts": ["meet"],
  "src/game/world/openworld/roof-range.ts": ["windmillTurn"],
  "src/game/ai/civilians/society-golf.ts": ["swingAt"],
  "src/game/ai/civilians/society-cells.ts": ["readCell", "fillCellDoors", "readWay", "walks", "actOf", "actIn", "readAct", "stands", "comesAndGoes", "readPacing", "readCot", "ledSeconds", "putAt"],
  "src/game/world/openworld/openworld-cells.ts": ["barsMet"],
  "src/game/engine/engine-openworld-graves.ts": ["update"],
  "src/game/engine/engine-openworld-cells.ts": ["frame", "letOut", "step", "place"],
  "src/game/engine/engine-onfoot-cell.ts": ["served"],
  "src/game/present/interiors/cell-doors.ts": ["update", "place"],
  "src/game/ai/civilians/society-roof.ts": ["roofSpotOf", "roofStairTicks", "easelStairTicks", "readRoofStay", "isUpOn", "isOnRoof"],
  "src/game/ai/civilians/society-easel.ts": ["hasTime", "goesOnFromEasel", "isAtEasel", "comesFromEasel"],
  "src/game/world/openworld/openworld-ways-up.ts": ["wayDown", "underARoof", "onLadder"],
  "src/game/engine/onfoot-figure.ts": ["hang", "stand", "sit", "settle", "kneel", "buy", "leave", "holds", "end", "drop", "step", "stepSeat", "takeSeat", "stepTo", "turnTo", "sinkTo", "turnHead"],
  "src/game/engine/engine-remote-hands.ts": ["frame", "change", "takeLate", "isThing", "fastest"],
  "src/game/engine/engine-onfoot-hands.ts": ["frame", "sheathe", "feetUnder"],
  "src/game/engine/engine-onfoot-golf.ts": ["frame", "stand", "wound"],
  "src/game/engine/openworld-things.ts": ["frame", "move", "lower", "land", "settleOnSide", "rest", "ride", "near", "halfHeight", "drop", "idOf", "spotOf", "knocks", "fallsOnGround"],
  "src/game/net/car-pose.ts": ["carriesWreck", "readCarPose"],
  "src/game/net/net-view.ts": ["drawSnapshots", "wasPlaced", "drawSkinTurns"],
  "src/game/net/drive-wire.ts": ["writeDrive", "readDrive", "showDrive", "showRest"],
  "src/game/engine/onfoot-shared.ts": ["knockOwnWalker", "dragOwnWalker"],
  "src/game/present/engine-ragdoll.ts": ["dollMotion", "dragDoll", "shiftDoll", "spawnOf", "removeDummy"],
  "src/game/present/civilian-figure.ts": ["writeFigureMatrix"],
  "src/game/present/engine-marks.ts": ["paint", "paintFine", "wipeGpu", "press", "walk", "print", "lie"],
  "src/game/present/snow-tracks.ts": ["roll", "print", "sized", "corner", "look", "place", "startOf", "recall", "fade", "upload", "lift"],
  "src/game/present/snow-past.ts": ["keep", "next", "lay"],
  "src/game/present/snow-press.ts": ["lift", "at", "again", "touch", "leave", "drag", "shadowOf", "boxShadow"],
  "src/game/present/car-snow.ts": ["frame"],
  "src/game/present/snow-scrapes.ts": ["lift", "again", "touch", "standOn", "settle"],
  "src/game/present/snow-wrecks.ts": ["again", "lie", "rise", "hasStirred", "isLow", "pointWay", "cut", "reach", "leave"],
  "src/game/present/snow-steps.ts": ["begin", "holds", "stop", "posed", "person", "animal", "settleAnimal", "laid", "goOn", "settles", "sole", "paw", "comesDown", "plant", "askGround", "pave", "lie", "rise", "put", "isNew", "lay"],
  "src/game/engine/body-follow.ts": ["recordTarget", "followAnchor"],
  "src/game/engine/people-index.ts": ["personOf", "kindOf", "idOf"],
  "src/game/engine/openworld-shared.ts": ["hear", "fresh", "bodyRecords", "drawnAt", "writePoseRows", "poseRows", "hide", "writeDummies", "threw", "dummy", "took", "personOfDummy", "knows", "giveBackRows", "unfollowRecorded", "placeable", "sortByDistance", "place", "drewBody", "drewDummy", "throwDummy", "reapDummies", "stale", "forgetDummy", "drawFigure", "isAstray"],
  "src/game/present/shop-spill.ts": ["update"],
  "src/game/present/water-spray.ts": ["draw", "fill", "write", "rise", "fall", "drift", "splash"],
  "src/game/present/wet-patch.ts": ["set"],
  "src/game/present/hydrant-water.ts": ["frame"],
  "src/game/present/ambient-bed.ts": ["set", "frame", "cheer", "sendLevels", "sendRate"],
  "src/game/present/ambient-levels.ts": ["daylight", "activity", "bedLevels", "emitterRate"],
  "src/game/present/ambient-dsp.ts": ["nextDraw"],
  "src/game/present/crash-cam-lead.ts": ["leadTarget"],
  "src/game/present/car-fades.ts": ["frame", "lend", "takeBack", "isPut", "step", "start", "standsIn", "hang", "forget"],
  "src/game/present/fade-doors.ts": ["begin", "add", "end"],
  "src/game/present/shot-fx.ts": ["update", "age", "fireFrom", "begin"],
  "src/game/present/untoned-nodes.ts": ["uncurved", "untone", "putBack", "endUntoned", "renderUntoned"],
  "src/game/present/engine-post.ts": ["drawOnWebGpu"],
  "src/game/present/look-chains.ts": ["lookOf"],
  "src/game/present/scene-environment.ts": ["follow"],
  "src/game/present/spectate-cam.ts": ["solidAt", "boundsOf", "gatherIn", "sightBlocker", "sightMeets"],
  "src/game/present/car-cover.ts": ["hidden", "behind", "blocked"],
  "src/game/present/shadow-proxy.ts": ["isOrthographic", "intersects", "stale", "rebuild"],
  "src/game/present/interiors/interior-doors.ts": ["update", "markOpeners", "touch", "tryHandle"],
  "src/game/present/interiors/room-lights.ts": ["refresh", "roomAt", "bakedAt", "litNow"],
  "src/game/present/room-people.ts": ["begin", "lightOf", "lightIn"],
  "src/game/present/interiors/interior-light.ts": ["bakeCorner", "bake", "crosses", "blocked"],
  "src/game/present/interiors/interior-bake.ts": ["step", "lightCorners", "slotOfKey", "holdsKey"],
  "src/game/present/eye-clear.ts": ["gatherAround", "liftOver", "aim", "chooseSwing", "searchSwing", "widen"],
  "src/game/present/drive-cam.ts": ["eyeFloor", "weighFollow", "rideStep"],
  "src/game/present/road-grid.ts": ["projectGrid"],
  "src/game/world/track.ts": ["projectPathAt"],
  "src/game/world/path-grid.ts": ["nearestOnPath", "scanNearest", "scanCell", "trySegment"],
  "src/game/world/surfaces.ts": ["heightInto", "bil", "cellHeight", "staticTopBox", "topsTopNearBox", "patchTop", "patchTopBox"],
  "src/game/present/garage-art.ts": ["idle", "hold"],
  "src/game/engine/engine-onfoot.ts": ["shoot", "knocked", "dragged", "settle", "aimsAtCentre"],
  "src/game/engine/repo-players.ts": ["honks", "count", "watches", "frame", "miss"],
  "src/game/engine/engine-onfoot-steer.ts": ["faceToward", "walkOver", "wantsToWalk"],
  "src/game/engine/engine-onfoot-rest.ts": ["frame", "end", "begin", "standAt", "goOn"],
  "src/game/engine/engine-onfoot-interact.ts": ["hold", "isIdle", "lookAtDogs", "seatGone", "walkAsked", "carryOn", "approach", "figure", "followHost", "does", "eyeDrop", "look", "settle", "offer", "offFacing", "buying", "converse", "lookAtSeats", "lookAtPeople", "lookAtProps", "lookAtThings", "atRest", "hangOn", "carryClimbOn", "himself", "sitThere"],
  "src/game/engine/engine-onfoot-talk.ts": ["frame", "notice", "wouldTalk"],
  "src/game/engine/engine-onfoot-coffee.ts": ["look", "clerkOf"],
  "src/game/engine/engine-onfoot-carry.ts": ["liftable", "pose", "spot", "drop", "letGo", "lose"],
  "src/game/engine/openworld-loads.ts": ["frame", "fit", "inHands", "loose", "slide", "astray", "tend", "rests", "fall", "release", "given", "giveBack", "taken"],
  "src/game/net/moved-props.ts": ["find", "heldBy", "add", "remove"],
  "src/game/present/ragdoll-props.ts": ["hold", "rests", "centre", "squeezed"],
  "src/game/present/ragdoll-ground.ts": ["hold"],
  "src/game/present/ragdoll-pool.ts": ["holdGround", "holdDollGround", "draw", "fadeFrame", "standOnStreet", "askPart"],
  "src/game/present/ragdoll-purse.ts": ["takeGround", "standOnStreet"],
  "src/game/world/openworld/held-items.ts": ["heldItem", "isWeapon", "isTasted"],
  "src/game/present/hand-grips.ts": ["palmOf", "forearmOf", "leashHandOf", "unseenPalm", "poseHeld", "turnWithHand", "raise", "raisedAt", "throughUse"],
  "src/game/present/screens/screen-atlas.ts": ["turnScreens", "phoneCell"],
  "src/game/present/screens/tv-light.ts": ["lightRoom", "darkenRooms"],
  "src/game/ai/civilians/society-tv.ts": ["isAtLeisure", "update"],
  "src/game/present/held-art.ts": ["begin", "add", "setTable", "stand", "end"],
  "src/game/present/hand-close.ts": ["closeHand", "closeFinger", "closeThumb", "palmRest", "armShort"],
  "src/game/ai/civilians/civilian-held.ts": ["heldOf", "writeHand", "carriedAlong", "atMeal", "servedTo", "writeTasting"],
  "src/game/ai/civilians/civilian-meal.ts": ["pick", "drinkOf", "stoopTreatOf", "partyTreatOf", "toGoOf", "hasTable", "chairAtHome", "intoMeal", "readHomeMeal", "readMeal"],
  "src/game/engine/onfoot-camera.ts": ["aim", "drawBack"],
  "src/game/engine/engine-onfoot-ride.ts": ["reach", "settle", "shedSeat", "unseated", "wheelGiven", "lateOut", "follow"],
  "src/game/engine/engine-openworld-seats.ts": ["frame", "seatRoster", "pick", "mayEnter", "exitSideOf", "myExitSide", "grip", "isRidden", "ridesAlong", "nearerRear", "pullsAt", "rideSeat"],
  "src/game/engine/engine-openworld-takeover.ts": ["frame", "tendFight", "tendRide", "settleScore", "lookOut", "gripOf"],
  "src/game/engine/engine-onfoot-shout.ts": ["frame"],
  "src/game/engine/engine-openworld-door-swings.ts": ["frame", "shouldShut"],
  "src/game/engine/onfoot-doors.ts": ["doorAt", "gapToDoor", "exitSide", "doorBlocked"],
  "src/game/present/seat-riders.ts": ["refresh", "begin", "drives"],
  "src/game/present/seated-drivers.ts": ["sync", "passengers", "figure", "shift"],
  "src/game/engine/engine-onfoot-arms.ts": ["pad", "frame", "wheelHeld", "wheelAim", "gunAt", "slotOfGun", "slotOfWeapon", "weaponAt"],
  "src/game/engine/engine.ts": ["tickInner", "fadeFrame", "storeCleared", "jumpIn", "aimMirror", "fixedStep", "wheelFrame", "scheduleSkins", "flushVisibleSkins", "updateCamera", "easeGridRevs", "pickCar", "pickDoll", "poseHandGun", "poseThings", "poseOwnThing", "bodiesOf", "rowOf", "lyingNear", "carUnder", "playerLoadHands", "layGun", "aimRay", "bodyHand", "ambientScene", "cuePhase", "cueTime", "cueWrecked"],
  "src/game/engine/skin-hold.ts": ["holdHidden", "holdDrift", "holdWaits"],
  "src/game/engine/engine-hand-gun.ts": ["model", "pose", "layOn", "layOnRow", "keepLay", "place", "toward"],
  "src/game/engine/ray-nearest.ts": ["find", "visit", "mesh", "triangles", "offer"],
  "src/game/present/engine-cine.ts": ["groundSeen"],
  "src/game/present/dummy-jiggle.ts": ["figureFrame", "swayShown", "settle", "begin", "step", "layHead", "layHair", "spinOf", "swing", "showLag", "pressApart", "addSway"],
  "src/game/present/ragdoll-mesh.ts": ["jiggle", "jiggleOnce", "isPosed", "partHalf", "door", "nearestHit", "slotHit", "hitSlot", "crosses", "aimParts", "skinMet", "skinPatches", "posedFrom", "eyes", "slide", "sizeAbout", "isSized", "place", "pack", "writeMatrix", "drawnAt", "posedAt", "ownRay", "closeHand", "palmRest", "armShort", "lift", "raised"],
  "src/game/engine/engine-core.ts": ["puffEngine", "fleetClosing", "contactEta"],
  "src/game/engine/engine-scenes.ts": ["stepDerby", "stackLookY"],
  "src/game/present/orbit-shots.ts": ["centroid", "pushFromPosts"],
  "src/game/present/engine-pistons.ts": ["sync"],
  "src/game/engine/world-step.ts": ["stepWorld"],
  "src/game/engine/engine-race.ts": ["markGhosts", "respawnIn", "drive", "follow", "step", "credit", "collide", "courseHit", "gridPedal"],
  "src/game/vehicle/vehicle-classes.ts": ["stepGridRev"],
  "src/game/engine/engine-race-field.ts": ["drain", "forPoles", "shootProp", "propMet", "nearestProp", "heardMaterial", "inTunnel"],
  "src/game/world/placements.ts": ["colliderGap"],
  "src/game/engine/engine-audio-feed.ts": ["pair", "wall", "frame", "slot", "touch", "enqueue", "scanCars", "scanPanes", "indexOf", "play", "scrapeSliding", "bodyMat"],
  "src/game/engine/engine-audio-steps.ts": ["frame", "touched"],
  "src/game/engine/engine-audio-barks.ts": ["frame"],
  "src/game/ai/civilians/dog-temper.ts": ["temperOf", "dogSizeOf", "barksBy", "openMouth"],
  "src/game/world/openworld/street-screens.ts": ["keepOffScreens"],
  "src/game/engine/engine-audio-effects.ts": ["frame", "next", "placed", "hearSparks", "hearBodies", "hearScratches", "hearCrush", "hearParts", "dragPart", "hearSwing", "hearFlap", "emit", "loose", "hearWheels", "hearWheel", "hearHubs", "hearWater", "cityEffect", "cityHit", "cityLanding", "placeInCity"],
  "src/game/present/ragdoll-cars.ts": ["gatherParts", "cull", "recull", "gather", "putLeaves", "within"],
  "src/game/present/ragdoll-reach.ts": ["setFrame", "intoFrame", "gather", "look", "foresee", "close", "keepNear", "frameOf", "strayed", "reaches", "gapSquared"],
  "src/game/present/ragdoll-step.ts": ["noteBodyHit", "logBodyHit", "isBody", "goDown"],
  "src/game/present/ragdoll-fall.ts": ["begin", "drive", "aim"],
  "src/game/present/street-lift.ts": ["askStreet", "ontoStreet"],
  "src/game/present/hung-proxies.ts": ["balls", "isShown", "hide", "hideAll"],
  "src/game/present/loose-mesh.ts": ["setMatrixAt"],
  "src/game/present/prop-tumble.ts": ["onStreet"],
  "src/game/present/parts-on-curb.ts": ["lend", "takeBack", "measure"],
  "src/game/present/cars-on-street.ts": ["frame", "stand", "lend", "takeBack", "isPut", "follow", "askWheel", "askBody", "askAt"],
  "src/game/present/engine-fx.ts": ["poof", "hear", "face", "streak", "paint", "split", "place", "drawnUp", "fly", "tipFlat", "spawn"],
  "src/game/vehicle/point-quads.ts": ["showQuads"],
  "src/game/present/facade-nodes.ts": ["copyOpenSlots", "copyPositions"],
  "src/game/engine/engine-audio-cues.ts": ["frame", "coursePlace", "hourOfDay", "derbyBoxMat"],
  "src/game/scenes/lawn-guard.ts": ["step", "alert", "moveGuards", "faceToward", "runOver", "intruder", "inSights", "fire", "shooter"],
  "src/game/scenes/figure-strike.ts": ["runsDown", "inCarFrame", "runDownBy", "looseRunsDown", "looseMiddle", "looseReach", "noteFlying", "flyingNear", "footing"],
  "src/game/vehicle/bumper-ride.ts": ["rideCover"],
  "src/game/vehicle/fitting-hold.ts": ["poseHeld", "frameCorners"],
  "src/game/vehicle/cover-tie.ts": ["poseTied", "moveBy"],
  "src/game/vehicle/lamp-bend.ts": ["readFrames", "layOnSkin", "standsAsBuilt"],
  "src/game/vehicle/lamp-hold.ts": ["skinMoved", "poseLampHeld", "settle", "uneven", "goWithSkin", "addSquare", "stepBy"],
  "src/game/vehicle/trim-ride.ts": ["ridePane", "rideSkin"],
  "src/game/vehicle/car-core.ts": ["moveGrilleStand", "poseFitting", "posePlate", "seatWipers", "forgetCover", "coverLies", "seatHeld", "seatLampFitting"],
  "src/game/vehicle/skin-sink.ts": ["rideRim", "raise", "stand", "lay", "readPoses", "standing", "depthsMoved", "readDepths", "noteHome", "press", "keepFaces", "spread", "sunkAt", "turned", "keptShare", "giveBack", "openBy", "poseOf"],
  "src/game/vehicle/car.ts": ["raiseSkin", "settleOwed", "shellSkin", "fitCover", "layCover", "coverStale", "noteHang", "finishSkin", "seatLamps", "syncPose", "stepBreakage", "updateSkin", "restPointOf", "surfaceAt", "cutAt", "scrape", "holdRewroteNormals", "roundHeldShells", "unheldSerial", "takeNetState", "netFrame", "waitForSkin", "drawNetSkin", "enterNetView", "rideMoved"],
  "src/game/vehicle/seat-ride.ts": ["leanOf", "standUnder", "rideDoorCard", "frameOf", "poseOnPane"],
  "src/game/vehicle/held-round.ts": ["draw"],
  "src/game/vehicle/attribute-writes.ts": ["writtenVersion"],
  "src/game/vehicle/normal-smooth.ts": ["listAround", "smoothNormalsNear"],
  "src/game/deform/fast-normals.ts": ["normalOf", "computeNormalsOf"],
  "src/game/vehicle/tyre-sag-near.ts": ["readFrame", "within", "frameCorner", "asksNothing", "follow", "skinStands", "list", "put", "place"],
  "src/game/deform/tyre-sag-kernel.ts": ["sagPass"],
  "src/game/vehicle/car-tyre-skin.ts": ["takeNormalsStale", "drawRound", "readHeld", "listChanged", "keepLifted", "indexOver", "liftSaggingSkin", "unheldSerial", "readWheels", "noteWheel"],
  "src/game/vehicle/cover-batch.ts": ["add", "put", "end", "pack", "copyShape", "drawInside"],
  "src/game/present/ragdoll-prop-reach.ts": ["tend", "watch"],
  "src/game/vehicle/tyre-carried.ts": ["admitCarried", "sameAdmission", "noteAdmission", "admitWheel", "findCaps", "capAtRest", "carryLift", "poseWithin", "recarry", "capLift", "listMoved", "forgetTouched"],
  "src/game/vehicle/paint-scrapes.ts": ["scrape", "slice", "commit", "runsOn", "append", "mergeNearest", "gap", "mergeInto", "newestSeverity"],
  "src/game/vehicle/car-parts.ts": ["shellSkin", "standBar", "placeBar", "noted", "hingesRest", "breakGlass", "syncAttachedParts", "advanceFlap", "poseParts", "settleParts", "poseOwed", "followParts", "paneFramed", "evaluateBreakage", "stepLooseParts", "freeObjects", "partsOffRest", "seatMirror"],
  "src/game/vehicle/buffer-store.ts": ["storeFloat", "storeMatrix"],
  "src/game/vehicle/wheel-batch.ts": ["begin", "add", "end", "went"],
  "src/game/vehicle/wheel-travel.ts": ["follow", "set"],
  "src/game/present/velocity-nodes.ts": ["update", "updateAfter"],
  "src/game/vehicle/interior.ts": ["foldSeats", "roofDrop", "poseBar", "fitBar", "barMoved", "barWaits"],
  "src/game/vehicle/bar-hold.ts": ["barInside"],
  "src/game/vehicle/part-geometry.ts": ["standOn", "placeOnStand"],
  "src/game/vehicle/loose-step.ts": ["stepLoose", "landOn"],
  "src/game/vehicle/loose-dent.ts": ["recordDent", "applyDents", "carve"],
  "src/game/deform/streamed-deform.ts": ["pullSensorsFromMasses", "bakeLocalSkin", "solveCages", "capCageCorners", "fitCagesToMasses", "sameBake", "flushSent"],
  "src/game/deform/deform-state.ts": ["massBaked", "stepCrush", "bakeSkin", "update", "flushSkin", "roofPast"],
  "src/game/deform/deform-contact.ts": ["stepStructure"],
  "src/game/deform/frame-tilt.ts": ["seatTilt"],
  "src/game/deform/hub-ride.ts": ["rideCage"],
  "src/game/deform/deform-solve.ts": ["stepMassSlice", "stepShapeMatch", "stepBeams", "stepSuspension", "standsOnHubs"],
  "src/game/contact/sat.ts": ["physicsSlice", "sliceSpeed", "satCars", "deepestIn", "bandGrazes", "outlineNormal", "clipCarToBarrier"],
  "src/game/contact/cage-outline.ts": ["sampleField", "worldBand", "bandsMeet"],
  "src/game/contact/pair-contact.ts": ["resolveCarPair", "impulseCar", "pushCar", "scrapePair", "pointVelocity", "exchangePair", "loadPair"],
  "src/game/contact/prop-contact.ts": ["propContact", "solidContact", "sideContact", "measure", "coplanar", "payKnock", "breakPost", "payPost", "tyreIn", "tyreContact", "tyrePost", "flingProp"],
  "src/game/world/posts.ts": ["blowGain", "breaksAt", "hitOf", "costOf", "bend", "leans", "slotOf"],
  "src/game/net/course-key.ts": ["writeCourseKey"],
  "src/game/contact/leaning-frame.ts": ["liesOver", "readAxes", "levelSolid", "tiltedSolid", "readSection", "sectionWithin"],
  "src/game/contact/door-contact.ts": ["leaningDoorMeetsSolid", "pointInBox", "underTop", "lidMeetsBox", "angleClearing", "shutLidOn"],
  "src/game/contact/body-face.ts": ["bodySpan", "outlineAcross", "cageAcross", "cutAcross", "faceOverlap", "faceDepth"],
  "src/game/contact/external-contact.ts": ["partContactPair", "partContact", "sweepLeaning", "shiftVelocities", "carRow", "takeRow", "moveAsOneBody", "exchange"],
  "src/game/vehicle/car-drive.ts": ["applyDrive", "input"],
  "src/game/vehicle/car-rest.ts": ["keepsSleeping", "settleIntact", "restHold", "driveAtRest"],
  "src/game/vehicle/seat-motion.ts": ["begin", "hold", "end"],
  "src/game/vehicle/drive-input.ts": ["readIntent", "shapeDrive"],
  "src/game/match/derby.ts": ["step", "think", "consumeBoosts", "snapshotAiCar", "leader"],
  "src/game/match/session.ts": ["step", "stepCar", "gates", "reroute", "measure", "stretch", "drafting", "busting", "settle", "deadline"],
  "src/game/ai/derby-ai.ts": ["think"],
  "src/game/ai/race-ai.ts": ["think", "plan", "line", "crowded", "pickRoute", "upcoming", "pointAhead", "charge", "rivalCrossCap", "crossCapFor", "flownCrest"],
  "src/game/ai/contact-guard.ts": ["guardContact", "otherSlot"],
  "src/game/ai/traffic.ts": ["think"],
  "src/game/ai/police.ts": ["drive"],
  "src/game/ai/cop-brain.ts": ["think", "attackTarget", "pursuitSteer"],
  "src/game/ai/input-fade.ts": ["applyAiDrive"],
  "src/game/ai/road-grip.ts": ["roadNow", "easeNow", "brakeNow", "easeWheel"],
  "src/game/ai/hunter.ts": ["drive", "update"],
  "src/game/present/pose-blend.ts": ["end", "present", "putBack", "restore", "blend"],
  "src/game/present/motor-sound.ts": ["update", "driveVoice", "driveParts", "windDown", "trackGear", "driveView", "driveAir"],
  "src/game/present/motor-parts.ts": ["partsOf", "crushShare", "mirrored", "dyingOrder", "cylinderStrength"],
  "src/game/present/motor-layers.ts": ["distanceCutoff", "distanceHighpass", "distanceHighpassQ", "highpassReach", "dopplerDelay", "step", "restart", "perspectiveGains", "perspectiveFor", "shiftStrength", "shiftKind"],
  "src/game/present/motor-voices.ts": ["assign"],
  "src/game/present/motor-tone.ts": ["motorRev", "accelLoad", "motorLoad", "motorRpm", "channelGains"],
  "src/game/present/world-music.ts": ["frame", "turnDecks", "follow", "send", "sideOf", "swell"],
  "src/game/present/interiors/club-lights.ts": ["update", "point", "aimHead", "aimLaser", "drift"],
  "src/game/present/song-deck.ts": ["play", "hold", "setLevel"],
  "src/game/engine/engine-openworld-music.ts": ["isPlaying", "hear", "hearClub", "hearOpenAir", "wayOut", "follow"],
  "src/game/engine/engine-openworld-radios.ts": ["frame", "hearInside", "hearBeside", "nearest", "play"],
  "src/game/engine/engine-openworld-air.ts": ["frame", "time", "awayFrom", "findRadios", "hearCar", "hearListener", "keepNearest", "follow", "unheard", "silence", "slotOf", "copySlot", "fall", "hearFrom"],
  "src/game/present/spoken-sound.ts": ["frame", "follow"],
  "src/game/engine/engine-openworld-voices.ts": ["frame", "watch", "noteHurt", "follow", "silence", "hush"],
  "src/game/ai/civilians/society-decks.ts": ["isDecksSpot", "playerAt"],
  "src/game/present/game-audio.ts": ["frame", "hit", "scrape", "playUi", "sendDuck", "crossMusic", "musicTarget", "ambientTarget", "stepCameraSpeed", "footstep", "hearAir"],
  "src/game/present/hit-sound.ts": ["hit", "scrape", "effect", "frame", "claim", "play", "deflam", "release", "followRate"],
  "src/game/present/hit-scrapes.ts": ["scrape", "frame", "startScrape", "stopScrape", "fadeScrape", "routePanner"],
  "src/game/present/truck-jingle.ts": ["frame", "follow"],
  "src/game/present/step-sound.ts": ["step", "claim", "release", "dropOld"],
  "src/game/present/step-synth.ts": ["stepGain", "stepDistanceGain"],
  "src/game/present/hit-synth.ts": ["hitSize", "hitGain", "distanceGain", "distanceCutoff", "hash32"],
  "src/game/present/scrape-synth.ts": ["scrapeCutoff", "scrapeGain"],
  "src/game/present/audio-mix.ts": ["duckDepth", "duckGain", "hit", "step", "take", "admit", "audibleImpulse", "busGain", "squealLevel", "scrubWheel", "markInk", "roadLevel", "roadHz", "squealHz", "thudGain", "slowRate"],
  "src/game/present/steady-audio.ts": ["updateMatrixWorld", "jump"],
  "src/game/present/tyre-sound.ts": ["frame", "measure", "assign", "holds", "aim", "place", "set", "delayTo", "forgetCar", "hearFrom", "parked", "wake"],
  "src/game/present/spatial-pan.ts": ["set", "hear"],
  "src/game/present/paint-scratch.ts": ["frame", "nextDents", "dentDue", "drawDents", "showFace", "draw", "touch", "sameStroke", "growRect", "stamp"],
  "src/game/present/paint-dents.ts": ["lay", "blurFaces", "layTriangle", "fillTriangle", "blurFace", "creaseFace"],
  "src/game/ai/civilians/civilian-leg.ts": ["legPose", "legPoseAtClock", "legPositionAtClock", "hasLeftStreet", "waitedWalk", "evadeAlarm", "keepBend", "cornerMiter"],
  "src/game/world/openworld/openworld-facade-solids.ts": ["hasStoop", "isRowhome"],
  "src/game/world/openworld/openworld-stoops.ts": ["liftFeet", "leadsToDoor", "keepOut", "leadOut", "keepOn"],
  "src/game/ai/civilians/civilian-crowd.ts": ["step", "separate", "addPrams", "joinHands", "moveTogether", "noteContacts", "startBump", "writeActivity", "writeHeld", "mayPush", "raisePush", "raiseBearingPush", "advanceBrain", "catchUp", "takeTicks", "raiseCrimes", "findHits", "findPunches"],
  "src/game/ai/civilians/winter-wear.ts": ["setOutTick", "dressesForCold", "outingWear"],
  "src/game/ai/civilians/crowd-placing.ts": ["fillPoses", "dressToGoOut", "mayBeInView", "layAbed", "liftOntoCar", "describe", "liftWalkers", "keepOverlaidOut"],
  "src/game/ai/civilians/crowd-poses.ts": ["sizeOf"],
  "src/game/ai/civilians/crowd-aftermath.ts": ["watchApproach", "raiseDangers", "raiseAmbulanceCalls"],
  "src/game/ai/civilians/street-fights.ts": ["step", "findPair", "inView", "staysToFight", "isOnHerSpot"],
  "src/game/ai/civilians/crowd-event-log.ts": ["logPair", "logHostEvent", "appendLog", "queueForBrain", "postBatch"],
  "src/game/ai/civilians/animal-spot.ts": ["placeAnimal", "dart"],
  "src/game/ai/civilians/dog-spot.ts": ["fill", "hasLetGo", "aimStray", "aimAtHeel", "lookRound", "roam", "passInside", "aimBeside", "measureOut", "aimAside", "isAhead", "sniffAt", "aimShort", "runTo", "turnTo", "holdBack", "aimDeed", "romp"],
  "src/game/present/leash-art.ts": ["update", "stepsIn", "findEnds", "isPut", "hang", "swing", "drawTogether", "keepOff", "lay"],
  "src/game/ai/civilians/civilian-look-word.ts": ["lookOf", "lookBits"],
  "src/game/ai/civilians/civilian-descent.ts": ["colouringOf", "toneOf", "hairOf"],
  "src/game/ai/civilians/civilian-traits.ts": ["traitOfLook", "traitDraws", "traitOf", "noteNeuroticism"],
  "src/game/ai/civilians/civilian-marks.ts": ["marksWord", "buildLevel", "ageBand", "spiritsOf"],
  "src/game/ai/civilians/civilian-body.ts": ["drunkOf", "stressOf", "stayOf", "wearPerHour", "petIsBy"],
  "src/game/ai/civilians/civilian-look.ts": ["placeMet", "inDoorway"],
  "src/game/ai/civilians/civilian-separation.ts": ["resolve", "list", "buildPairs", "addPair", "relax", "pushApart", "move", "moveOne", "ease", "remember"],
  "src/game/ai/civilians/civilian-contact.ts": ["carGap", "comingAt"],
  "src/game/ai/civilians/crowd-walkers.ts": ["clear", "add", "addBody", "addPram", "place"],
  "src/game/engine/engine-openworld.ts": ["step", "frame", "frameDark", "readPoles", "tellPoles", "standInOwn", "personSpot", "feedWalkers", "onlookers", "landWalkerStrike", "shoot", "shootCar", "releaseGotUp", "writeBodies", "hearBodies", "hearFoot", "writeFoot", "playerAway", "sightOthers", "cableFrame", "hosted", "meet", "lookAlong", "wallBetween", "playerPlace", "playerSlot", "hookHeld", "hookCount", "hookHeldAt", "armsHeld", "ownDoes", "seatTaken", "heldBy", "litterAt", "isLifted", "thrownAt", "stroke", "animalAt", "shotMade", "placeNamed", "nameHook", "carIsEmpty", "stepBodies", "spendGrace", "ambulancePasses", "showPeople", "placeMedics"],
  "src/game/engine/engine-openworld-grace.ts": ["has", "spend"],
  "src/game/engine/engine-openworld-weather.ts": ["frame", "lighten"],
  "src/game/engine/engine-drawn-weather.ts": ["turn", "move", "freeze", "left", "ease"],
  "src/game/engine/engine-course-weather.ts": ["frame", "lighten"],
  "src/game/world/openworld/weather.ts": ["weatherAt", "strokeAt"],
  "src/game/engine/engine-weather.ts": ["frame"],
  "src/game/present/rain.ts": ["frame"],
  "src/game/engine/engine-remote-guns.ts": ["frame", "placeHand"],
  "src/game/engine/engine-tether.ts": ["heldPoint", "heldPlace"],
  "src/game/engine/openworld-cables.ts": ["writeCables", "frame"],
  "src/game/engine/engine-openworld-acts.ts": ["hear", "hearGetIn", "hearHookFire", "admit", "punchBy", "shootBy", "punchLanded", "shootLocal", "draw", "scatter", "punch", "aimFromMuzzle", "faceTarget", "nearestToTorso", "apartFromTorso", "namedPoint", "lay"],
  "src/game/engine/engine-openworld-named.ts": ["namedFits", "namedReach", "personAt", "playerAt", "namePerson", "name", "nameCar", "nameHook", "place"],
  "src/game/net/act-codec.ts": ["readNamed"],
  "src/game/net/seats-codec.ts": ["exitDoorArg", "exitDoorOf"],
  "src/game/present/civilian-art.ts": ["update", "fadeFrame", "cut", "partPoint", "closeHand", "palmRest", "refreshSight", "selectNearest", "assignSlots", "dressSlot", "poseDummies", "drawFigures", "cacheFigureColours", "writeFigure", "roomLightOn", "treadSnow", "keepWay"],
  "src/game/present/animal-art.ts": ["update", "drawRows", "placeNecks", "kindOf", "postureOf", "easePosture", "easeTurns", "drawBodies", "write", "finish", "groundUnder", "standOn", "drawStance", "lookAhead", "plantAt", "treadSnow", "doingOf"],
  "src/game/present/animal-figure.ts": ["neckTop", "animalBody", "animalPlant", "animalLegs"],
  "src/game/engine/engine-openworld-car-look.ts": ["met", "rayIntoCar"],
  "src/game/present/openworld-signs.ts": ["update"],
  "src/game/present/openworld-shop-signs.ts": ["update"],
  "src/game/present/dummy-eyes.ts": ["keep", "turn", "advance", "blink", "aim", "step"],
  "src/game/present/crowd-between.ts": ["keep", "show", "giveBack", "copy"],
  "src/game/present/civilian-pose.ts": ["poseCivilian", "offFeet", "standOnStreet", "raise", "top"],
  "src/game/present/dummy-seat.ts": ["readSeat", "readFoot"],
  "src/game/present/civilian-anim-walk.ts": ["landsAhead", "readStride", "readStep", "strideLeg", "strideArm", "fillWalk"],
  "src/game/present/civilian-anim-limbs.ts": ["solveTwoBone", "solveLeg", "readFootRise"],
  "src/game/present/civilian-anim-manner.ts": ["readManner", "addManners"],
  "src/game/present/civilian-anim.ts": ["poseActivity", "fillBase", "mirrorIndexOf", "plantOnTreads", "readAnkle", "reachAnkle", "readTread", "readClimb", "levelClimbingFeet", "fillPersonal", "applyClip", "bearHerself", "seatPelvis", "solveLegs", "solveHands", "restHands", "holdItem", "sip", "reachForDoorPoint", "reachForDoor", "lookAtPartner", "applyGaze", "readCarried"],
  "src/game/present/civilian-anim-smoothing.ts": ["drawnInto", "begin", "refreshNerve", "limitTreads", "keepTreads", "apply", "walk"],
  "src/game/present/civilian-gaze.ts": ["update", "step", "know", "forget", "runClocks", "poll", "inSight", "target", "atFace", "facesPartner", "aim", "goalTowards", "towards", "moveEyes", "offer", "ease", "writeOut"],
  "src/game/present/civilian-gaze-constants.ts": ["hash16"],
  "src/game/present/civilian-gaze-poll.ts": ["cellKey", "build", "passerAhead", "loadSelf", "carTrial", "rowTrial", "takeRow", "considerPasser", "attractorInView", "considerGlance", "chooseLook"],
  "src/game/present/civilian-gaze-table.ts": ["moveRow", "stillRow", "refreshStimuli"],
  "src/game/engine/engine-openworld-gaze.ts": ["frame", "update"],
  "src/game/engine/engine-openworld-minds.ts": ["frame"],
  "src/game/engine/engine-openworld-thoughts.ts": ["show", "frame", "findNearest", "lay"],
  "src/game/hud/head-labels.ts": ["layHeads"],
  "src/game/present/minds/crowd-minds.ts": ["setOn", "frame", "timeOut", "keep", "fanOut", "schedule", "turnScheduled", "scanPulses", "knownPulse", "notePulse", "groupAround"],
  "src/game/present/minds/minds-read.ts": ["hearLately", "readGroup"],
  "src/game/present/minds/thought-situation.ts": ["clear", "see", "lookWeight", "pickFallback"],
  "src/game/ai/civilians/civilian-car-door.ts": ["carDoorOpenness", "carDoorOpennessOf", "carDoorSpot"],
  "src/game/engine/engine-openworld-cars.ts": ["step"],
  "src/game/engine/engine-openworld-doors.ts": ["carStandsNear", "clientCarSpot", "isDoorSpace"],
  "src/game/present/civilian-anim-rig.ts": ["renderRig", "renderArm", "renderLeg", "placePart", "setAboutX", "setAboutY", "setAboutZ", "setTorsoRotation", "setLimbRotation"],
  "src/game/ai/openworld-crime/fight-rules.ts": ["step", "copNearFight", "instigatorSlot"],
  "src/game/ai/openworld-crime/foot-law.ts": ["advance", "poll", "stepCase", "stepSubject", "stepOf", "aimCops", "refreshSpots", "offenceCleared", "callCops", "releaseHeld", "caseCopSees", "sees", "watchCrossings", "copWhoSees", "spareKnocked", "letGo", "keepAt", "keepNowhere", "witnessed", "raiseArrest", "carDelivered", "keepHomeCars"],
  "src/game/ai/openworld-crime/suspects.ts": ["step", "copsNear", "nearestCop", "stepAtLarge", "stepStanding", "stepFighting", "stepFleeing", "endRun", "stepFallen", "stepHidden", "stepThrough", "stepSeizing"],
  "src/game/ai/openworld-crime/getaways.ts": ["step", "hasCar", "isPlanStep", "tryNext", "findNext", "stepIn", "giveUp", "swingDoors", "poseIn"],
  "src/game/ai/openworld-crime/chase-ladder.ts": ["add", "tick", "hideLeft"],
  "src/game/ai/openworld-crime/chases.ts": ["step", "stepPlayer", "stepDriver", "goOnFoot", "keepCar", "sendCars", "addRunner", "addQuarry", "lookForStolen", "onFoot", "atWheel", "isSeen", "goOnBeside", "runsByCar"],
  "src/game/ai/openworld-crime/cop-climbs.ts": ["isUp", "goFor", "wayFor", "send", "begin", "lay", "step", "climb", "paceOf", "playerOver", "overRoofs", "headDown", "wayDown", "walkOver", "settle"],
  "src/game/ai/openworld-crime/roof-routes.ts": ["isOnward", "serves", "crossing", "roofOf", "under", "footOf", "holds", "overEdge"],
  "src/game/ai/openworld-crime/cop-tackle.ts": ["divedFor", "step", "isClose", "takeOff", "dive"],
  "src/game/ai/openworld-crime/player-hold.ts": ["step", "stepTackles", "isDown", "nearestCop", "dropLost", "stepHeld", "bearingOf", "moveIn"],
  "src/game/ai/openworld-crime/cop-spacing.ts": ["aimRound", "findTaken", "isFree", "keepApart", "givesWay", "keepOffPlayers", "keepOffSuspects", "giveWay", "standAt"],
  "src/game/ai/openworld-crime/chase-pack.ts": ["step", "drive", "nearest", "look", "dropFarthest"],
  "src/game/ai/openworld-crime/foot-cops.ts": ["step", "patrol", "run", "noCornerNearer", "replanIfAimMoved", "nearestFree", "isFree", "nearestOfCase", "nextCorner", "isRecent", "remember", "hasStopped", "phone", "phoneLeft", "gettingOutFor"],
  "src/game/ai/openworld-crime/hurdles.ts": ["find", "takeIn", "meets", "clip", "pose"],
  "src/game/ai/openworld-crime/foot-walkers.ts": ["isOver", "flyOn", "fly", "hasHurdleTo", "freeWay", "advance", "plan", "moveToward", "metresTo", "nearestNode", "nearestSeenNode", "scanSeenNode", "nextNode", "straightClear", "snapshot", "drawnX", "drawnY", "drawnZ", "canStep", "shift", "drawnYaw", "drawnStride", "carry", "leash"],
  "src/game/ai/openworld-crime/flight.ts": ["plan", "fillDanger", "fearCopsInSight", "homeAhead", "hideAhead", "farCorner", "corner", "copGap", "backStepsOf", "isBackClear", "isCopWithin"],
  "src/game/ai/openworld-crime/crime-scene.ts": ["step", "swingCopDoor", "isLeftByCop", "findCopHits", "applyDueCopDowns", "applyDueSpared", "applyDueFootEvents", "liftHeard", "markHeardCops", "keepAt", "keepNowhere"],
  "src/game/engine/engine-openworld-law.ts": ["hearArrest", "feedCops", "hearCopDowns", "hearSpared", "hearFootEvents", "endOldChases", "feedFoot", "noteFooling", "nearestWalker", "hearAsker", "hearRides", "writePoses", "dressHeard", "reportsStray", "keepOn"],
  "src/game/engine/engine-openworld-medics.ts": ["feed", "writePoses", "placeCrew", "place", "dress"],
  "src/game/engine/ambulance-crew.ts": ["step", "begin", "comeOut", "goThere", "passDoors", "keepOff", "seeToHer", "carry", "poseLitter", "getIn", "pose", "floorAt", "cameInAt", "waits", "isOff", "holdBack", "walkTo"],
  "src/game/engine/saved-spot.ts": ["step", "settle", "isOnGuard", "isUpright", "feed", "writePoses"],
  "src/game/engine/chair-errand.ts": ["step", "feed", "writePoses", "lift", "setUp", "follow", "walkTo", "pose"],
  "src/game/engine/city-works.ts": ["step", "work", "walk", "fetch", "standItUp", "writePose", "isFrightened", "isOnShift", "feed", "writePoses", "read", "mendUnseen", "sendOut", "hasDue", "nextJob", "goTo", "takeNext", "goBack", "mustFetch", "isStillSo"],
  "src/game/engine/engine-openworld-arrest-rides.ts": ["hear"],
  "src/game/ai/openworld-crime/crime-poses.ts": ["overlaySuspects", "fillCopPoses", "writeArrestActivity", "writeGettingOut", "drawnByLaw", "standOnStoop", "writeHop", "hopHeard", "liftHeard", "liftHeardSuspects"],
  "src/game/ai/openworld-crime/arrests.ts": ["grip", "escort", "step", "isInWreck", "stepWreck", "stepEscort", "stepToCar", "stepDoor", "alight", "takeToDoor", "nodeAhead", "finishEscort", "walkToStation", "leadTo", "leadAlongStreet", "sendOtherCopsBack", "sendCopBack", "readAtDoor", "standAtDoor", "poseAtDoor", "isAboard", "stepRoundCar", "swingDoors", "rideOff", "letOut", "isCarThere", "leaveCar", "breakOff"],
  "src/game/ai/openworld-crime/round-car.ts": ["roundCar"],
  "src/game/ai/openworld-crime/car-boarding.ts": ["eased", "act", "stand", "copAtDoor", "suspectAtDoor", "copDoorOpenness", "pairDoorOpenness"],
  "src/game/ai/openworld-crime/patrol-cars.ts": ["isNearestAfter", "step", "hasCrashed", "wouldBlockCrossing", "stepToScene", "stepToStation", "stepPursuit", "stepHunt", "lineUp", "stepLineUp", "laneBefore", "letNearestOut", "hasRoomToGetOut", "canUseDoor", "holds", "isLeftBehind", "swingOut", "toTraffic", "isAfter", "placeOf", "pursue", "stepOut", "enlist", "holdSlow", "driveSlot", "followStreets", "convey", "keepHome", "carForArrest", "isStill", "finishRide", "driveHome", "sees", "isIdle"],
  "src/game/ai/openworld-crime/pursuit-driver.ts": ["drive", "openHeading", "clearRun", "carLimit", "solidLimit", "peopleLimit", "brakeForPeople"],
  "src/game/ai/openworld-crime/traffic-patrol-ports.ts": ["kerbAhead", "inCrossing"],
  "src/game/ai/openworld-traffic/traffic-sight.ts": ["clearAhead", "clearAheadThen", "walkersAheadThen"],
  "src/game/ai/openworld-crime/crossing-watch.ts": ["crossingOf"],
  "src/game/ai/openworld-crime/player-law.ts": ["step", "canBreakOut", "hearCall", "chaseOf"],
  "src/game/ai/openworld-crime/state-offence-source.ts": ["reportDoneTick", "offenceSpot", "offenceTick"],
  "src/game/ai/openworld-crime/traffic-signals.ts": ["againstSignal", "nearestJunction"],
  "src/game/ai/openworld-traffic/traffic-driver.ts": ["think", "straighten", "turnLimit", "signalLimit", "turnAtUnlit", "leadLimit", "gatherAhead", "personNearAhead", "someoneWalksTo", "walkerNear", "cableAcross", "laneAhead", "rollBack", "swingOut", "clearOfPeople", "isHalted"],
  "src/game/ai/openworld-traffic/traffic-cables.ts": ["read", "readOne", "cutHigh", "liesFor", "ties", "holds", "holdsNow", "holdsForGood", "allOn", "lyingNear"],
  "src/game/ai/openworld-traffic/crossing-order.ts": ["ask", "isHeld", "brake", "look", "counts", "crosses", "goesFirst", "canStopNoMore", "stopSpeed", "along", "phaseAt"],
  "src/game/ai/openworld-traffic/pull-out.ts": ["look", "back", "begin", "isSwinging", "keepOff", "swing", "clears", "stroke", "isBoxedAhead", "plan", "swingClears", "advance", "isOut", "widest", "along", "gatherNear", "across"],
  "src/game/ai/openworld-traffic/turn-back.ts": ["tend", "patience", "begin", "turnsNear", "drive", "canTurn", "turnRound", "inch", "lockThatFits", "backDown", "roll", "fits", "someoneNear", "facesOut", "faces", "pointGap", "bodyGap", "cornersFrom"],
  "src/game/ai/openworld-traffic/shut-streets.ts": ["find", "remember", "isShut", "avoids", "fillAvoided", "shutBy"],
  "src/game/world/openworld/openworld-roads.ts": ["nearestLine", "isWithinStreet"],
  "src/game/ai/openworld-traffic/getaway-driver.ts": ["isRevving", "hasOwnWay", "lookForCourse", "drive", "isBoxedIn", "roomToPeople", "beginShove", "shove", "dash", "passPeople", "clearOfPeople", "isCrossedBefore", "hasRoom"],
  "src/game/ai/openworld-traffic/city-course.ts": ["drive", "see", "courseAt", "take", "turnOff", "numberCars"],
  "src/game/ai/openworld-traffic/tow-truck.ts": ["step", "watch", "isStray", "isStill", "next", "steer", "isClear", "isInWay"],
  "src/game/ai/openworld-traffic/repo-truck.ts": ["step", "keepLot", "next", "isCrooked", "isStill", "freeSlot", "has"],
  "src/game/ai/openworld-traffic/tow-hook.ts": ["step", "pull", "isInLane", "isPast", "isPastFrom", "isFree", "wind", "leastLength"],
  "src/game/ai/openworld-traffic/garage-door.ts": ["step", "isWantedUp", "isDoorwayTaken"],
  "src/game/ai/openworld-traffic/standing-pass.ts": ["tend", "goOn", "passes", "offsetAt", "findLane", "place", "standsForGood", "staysPut", "wayRound", "laneFreeFrom", "junctionsAllow", "carInBox", "sideReach", "offLine", "laneRound", "personOnRoad", "onRoad", "someoneComes", "metresToRed", "inPassLane", "speedBeside", "isDriven", "leave", "isShut", "blocker", "roomToTurn", "clearBehind", "isBehind", "callBehind", "isStill", "cableOnLane", "noteCables"],
  "src/game/ai/openworld-traffic/mover-fleet.ts": ["step", "inputOf", "haltBeside", "isBeside", "tend", "tendParked", "tendDriving", "wayClear", "quitSpace", "seesShutStreet", "isReachable", "goAnotherWay", "keepOutOfShut", "keep", "isStolen", "stolenOwner", "isStolenParked", "standsToTake", "waitsInStreet", "farSpace", "giveBack", "tendPushedOut", "giveUp", "isUnwatched", "isOutOfSight", "unseenAndFar", "standIn", "getsAway", "flees", "easeRevs", "ownWay", "tendGetaway"],
  "src/game/ai/openworld-traffic/openworld-traffic.ts": ["step", "drive", "inputOf", "refreshSnaps", "watchSignals", "clipSpot", "clipAtClaim", "clipFits", "carPoseOf", "occupantAt", "holderOf", "claimMovable", "moveClaim", "carToTake", "canTake", "keepCar", "isOpenGround"],
  "src/game/ai/openworld-traffic/traffic-ports.ts": ["inSpace", "carBehind", "spotBlocked", "spotUnseen"],
  "src/game/ai/openworld-traffic/shot-seats.ts": ["step", "tend", "tendAdrift", "tendDriven"],
  "src/game/ai/openworld-traffic/shot-wheel.ts": ["isAdrift", "holds", "adrift", "braked"],
  "src/game/engine/engine-openworld-shot-seats.ts": ["hear", "note", "bearingOf", "shareOf", "meet", "intoCar"],
  "src/game/vehicle/seat-body.ts": ["seatMet", "seatTurn"],
  "src/game/ai/openworld-traffic/red-light-watch.ts": ["observe", "nearestJunction"],
  "src/game/ai/openworld-traffic/ambulance.ts": ["step"],
  "src/game/ai/openworld-traffic/city-services.ts": ["step", "tend", "isDue", "reads", "aim", "advance", "goOn", "truckRound", "bringOut", "comeOut", "standUp", "retire", "putAway", "letGo", "table", "spot", "leavesAt", "unseen", "hasDriver"],
  "src/game/ai/civilians/city-transit.ts": ["readTruck", "readSweeper", "readRound", "sweptWay", "isBesideWay", "busRuns", "readCrew", "crewWalks", "truckTail"],
  "src/game/ai/civilians/ice-cream-line.ts": ["goesForIceCream", "lineNode", "stopIndex", "stopAt", "wasThere", "readLine", "coneLeft"],
  "src/game/ai/civilians/society-bus.ts": ["goesByBus", "readBusStop", "stroll", "readAway", "timeAway", "setBusDoor", "setPlacePoint", "wayMetres", "walkAtStop", "isStillToCome"],
  "src/game/ai/civilians/society-litter.ts": ["tipBins", "sweepStreets", "litterNear", "takeAllNear"],
  "src/game/engine/engine-openworld-services.ts": ["hear", "dress", "strip", "collector"],
  "src/game/engine/engine-openworld-car-people.ts": ["read", "note", "at", "occupantAt", "takenMask", "namedAbout", "getawayDriverOf", "revsUp", "getawayCarOf", "driverLook", "letOut"],
  "src/game/present/litter-art.ts": ["update", "lay", "slide", "onGround"],
  "src/game/engine/street-sweeper.ts": ["isUnderfoot", "middleOf", "step", "draw", "drawLitter"],
  "src/game/present/service-shells.ts": ["update", "flash", "swing", "turnLeaves"],
  "src/game/ai/openworld-traffic/kerb-cars.ts": ["step", "tend", "findEyes", "nearestWanted", "consider", "distanceToEyes", "evictFarthest", "farthestUnseen", "wears", "pooledSlot", "standIn", "bring", "farthestSpare", "keep", "isPooled"],
  "src/game/ai/openworld-traffic/trip-route.ts": ["projectOnRoute", "pointAtArc", "laneAt", "layPullIn", "emitPullIn", "swingsWide", "isTight", "pushOnLane", "addPoint"],
  "src/game/present/traffic-lights.ts": ["update", "paint"],
  "src/game/present/showcase-far-art.ts": ["frame"],
  "src/game/ai/civilians/society-commuters.ts": ["fillCommuterFeed", "driverStopped"],
  "src/game/ai/civilians/society-aboard.ts": ["read", "at"],
  "src/game/ai/civilians/society-activity.ts": ["readActivity", "readActivityAtClock", "walkOver", "readWalk", "readOutdoor", "readIndoors", "readSitting", "readStoopSitting", "readKerbSeat", "walkStoop", "readFight", "fightEndTick", "stepAside", "standAtDoor", "outAtDoor", "companionIsHere", "readFlinch", "standAt", "readWatcher", "faceHazard", "stepBack", "bearingYaw", "swingLandingIn", "findWalkerStrike", "readRoom", "readBuying", "placeAt", "spotOf", "readLeaving", "readGraveside", "readAsleep", "walkTogether", "isBaby", "readHand", "readOnRoof", "readSeatAt", "standOnOwnFloor", "readAtEasel", "walkRoof", "readRoofSpot"],
  "src/game/ai/civilians/society-awake.ts": ["isAsleep", "hostTonight", "hostOnAir", "houseOnAir"],
  "src/game/world/openworld/graveyard.ts": ["mournerWay"],
  "src/game/present/stretcher-art.ts": ["update", "place"],
  "src/game/present/life-art.ts": ["update", "stageOf", "isOut", "roll", "lift"],
  "src/game/ai/civilians/society-act-reader.ts": ["playAct", "readStreetAct", "readWalkingAct", "hasCompany", "isSociable", "seatedBeside", "isInRoom", "readRoomAct"],
  "src/game/ai/civilians/society-cues.ts": ["isActing", "ticksToSpot"],
  "src/game/ai/openworld-crime/nuisance-watch.ts": ["step", "copIsNear"],
  "src/game/ai/civilians/society-aisle.ts": ["nearestNode", "depthOf", "meeting", "climb", "onSegment", "childBelow", "edgeYaw", "walkAisle", "climbTo", "walkSlot", "doorSpot", "leftSpotAt", "fromSpotTable", "walkOutTicks", "planRoom", "roomEnds", "copySpot", "walkRoom", "aimWalk"],
  "src/game/ai/civilians/society-venues.ts": ["hasDoor", "isOutOfDoors", "openAirSpot"],
  "src/game/ai/civilians/society-open-air.ts": ["readOpenAir", "isSettled", "companyOf", "lieDown", "getsUp"],
  "src/game/ai/civilians/society-seats.ts": ["spotTable", "roomPoints", "laneOf", "isStaffIn"],
  "src/game/ai/civilians/society-crime.ts": ["collect", "targetIsThere", "crimeKindOf"],
  "src/game/present/civilian-dress.ts": ["wrapUp", "capOf", "dressOfLook", "dressOfRow", "dressOfPerson", "writeLinearColour", "scrambleLook", "fieldOf"],
  "src/game/present/openworld-sight.ts": ["someoneInside", "update", "readEye", "seen", "seenAtProbe", "observe", "somePlayerCouldSee", "observeAtProbe", "seenThroughFace", "recordSighting", "allBlocked", "unseenFor", "reset", "near", "nearProbe", "askAbout", "someEyeSees", "inFrustum", "hiddenFrom", "rayBlocked", "blocks", "clipSlab"],
  "src/game/present/openworld-car-lod.ts": ["frame", "judge", "showAll"],
  "src/game/ai/openworld-auto/auto-director.ts": ["step", "cut", "interrupt", "hottest", "interestOf", "pick", "best", "adjusted", "stay", "go", "take", "add", "clear"],
  "src/game/ai/openworld-auto/auto-interest.ts": ["activityInterest", "moodInterest", "purposeInterest", "eventInterest", "copInterest", "driverInterest"],
  "src/game/ai/openworld-auto/auto-scan.ts": ["fill", "fillCrowd", "plotOf", "heatFromLog", "warm", "fillCops", "fillDrivers", "watchableCar", "watchable", "personPose", "carPose", "poseOf", "isSomebodyNear", "isNearOne", "lyingPose", "carOf", "driverOf", "hiddenPose"],
  "src/game/present/openworld-auto-cam.ts": ["update", "followHeading"],
  "src/game/match/city-crash.ts": ["step", "earns"],
  "src/game/present/lens-metal.ts": ["nearMetal"],
  "src/game/engine/any-input.ts": ["touched", "isPushed"],
  "src/game/engine/thrown-film.ts": ["frame", "followBody", "turnFromComer"],
  "src/game/engine/engine-city-cine.ts": ["hit", "hear", "aim", "tick", "watch", "watchNext", "play", "directCuts", "cutToThrown", "keepOwnView", "giveViewBack"],
  "src/game/present/city-film-cam.ts": ["update", "isLost", "next", "spotAt", "places", "accepts", "look", "sees", "sideOf", "passed", "keepOutside", "lineOf", "isInBox", "isBehind", "isHidden", "stand"],
  "src/game/present/room-solids.ts": ["at"],
  "src/game/engine/engine-openworld-cull.ts": ["frame", "anyoneNear"],
  "src/game/engine/engine-openworld-ambulance.ts": ["note", "hear", "newestCalled"],
  "src/game/engine/engine-openworld-door-clips.ts": ["frame", "want", "carAt"],
  "src/game/present/walker-floor.ts": ["under", "pace", "stand", "solidsHeight", "walled", "edgeAhead", "cutsShoulders", "indoors"],
  "src/game/present/walker-gait.ts": ["restHeight", "clearHeight"],
  "src/game/world/stairs.ts": ["heightAt", "flightHeightAt"],
  "src/game/present/ragdoll-throw.ts": ["meetWalkers", "dollRoped", "holdProp", "propRests", "propAt"],
  "src/game/engine/ragdoll-body-host.ts": ["roped", "torso", "path", "steer", "look", "standing", "steady", "holds", "getUp", "groundAt", "motion", "drag", "shift", "veil", "hold", "leap"],
  "src/game/engine/openworld-bodies.ts": ["step", "changeClothes", "strayed", "tellFall", "drawAs", "tend", "noteWay", "wayLeft", "eligible", "aimNecks", "hookedSpots", "canStand", "farthestToRelease", "follow", "takeFor", "giveUpFor", "aim", "unfollow", "has", "torsoOf", "standing", "personOfSlot", "followedCount", "followedPerson", "writeHooked", "forget", "ropedPerson", "knockPerson", "playerOfSlot", "motionOf", "writeUnfree", "putRecord", "releasePerson", "seat", "copyLook", "copyMotion", "isAstray", "isTouched", "isMetSoon", "isComingAt", "standOnBodies", "tableOf"],
  "src/game/world/openworld/place-footprints.ts": ["inside"],
  "src/game/present/ragdoll-walker.ts": ["stagger", "rootSpeedAlong", "facesInto", "holds", "heldArm", "hang", "follow", "leavesGround", "slotAhead", "keptFrom", "perches", "rides", "staysIn", "fly", "limbsPass", "mirrors", "sprints", "step", "look"],
  "src/game/present/walker-leap-plan.ts": ["stand", "planSprint", "knot", "topAhead", "edgeAhead", "runsAt", "shoulderGap", "isCarToLeave", "softBeyond", "wayClear", "overIt", "ontoIt", "planBack", "faces", "standIn", "catches", "edgeInAir", "takeOver", "feelsWall", "upAt"],
  "src/game/present/walker-leap.ts": ["takes", "goes", "step", "mirror", "heldBack", "followWay", "cross", "lowest", "move", "fly", "overWhat", "stands", "holds", "reachesFor", "hangsOn", "loses", "fallsFree"],
  "src/game/present/walker-leap-pose.ts": ["hold", "shape", "legs", "arms", "over", "clears", "climbs", "dips", "landing", "hops", "strides", "falls", "grip", "loosens"],
  "src/game/present/walker-reach.ts": ["top", "footing", "drift", "riseAt", "tips", "walled", "down", "within"],
  "src/game/present/walker-arm.ts": ["solveArm"],
  "src/game/present/ragdoll-loose.ts": ["topUnder"],
  "src/game/present/street-mirror.ts": ["aim", "follow", "draw", "look", "begin", "light", "pictures"],
  "src/game/present/gpu-trail.ts": ["frame"],
  "src/game/ai/civilians/power-table.ts": ["stepPower", "blockAt", "isDark", "isAnyDark", "isPoleDown"],
  "src/game/ai/civilians/society-blackout.ts": ["isPlaceDark", "isDarkShut", "stirInTheDark", "hasReason"],
  "src/game/vehicle/street-node.ts": ["show", "setSky"],
  "src/game/contact/tether.ts": ["solveTethers", "spans", "prepare", "holds", "wanted", "pull", "tensionAfter", "wear", "push", "pointVelocity", "inverseMassAt", "placeEnd", "anchor", "setDrawn", "pulled", "pullsCar", "leadOf", "tows"],
};
const KNOB_CONTEXTS = new Set(["kernel", "world", "deform", "vehicle", "contact", "scenes", "ai"]);
const MAX_FILE_LINES = 800;
const MAX_FUNCTION_LINES = 150;

const isTest = (f) => /\.(test(-util)?|ai-long-run|parity)\.ts$|\/test-support\.ts$/.test(f);
const contextOf = (f) => CONTEXTS.find(([, , pats]) => pats.some((p) => (p.endsWith("/") ? f.startsWith(p) : f === p)));

// Tracked and new (untracked, not ignored) files as they are on disk, so a lane's pre-commit gate sees its new files.
const lsFiles = (dir) =>
  execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", dir], { cwd: ROOT, encoding: "utf8" })
    .split("\n")
    .filter((f) => f && existsSync(path.join(ROOT, f)));
const files = lsFiles("src").filter((f) => /\.(ts|tsx|js|mjs)$/.test(f) && !f.endsWith(".d.ts") && f !== "src/routeTree.gen.ts");

function resolveImport(from, spec) {
  let base;
  if (spec.startsWith("@/")) base = "src/" + spec.slice(2);
  else if (spec.startsWith(".")) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  base = base.replace(/\?.*$/, "");
  for (const cand of [base, base.replace(/\.js$/, ".ts"), base + ".ts", base + ".tsx", base + ".js", base + "/index.ts"]) {
    if (existsSync(path.join(ROOT, cand)) && !cand.endsWith("/")) return cand;
  }
  return base;
}

const parsed = new Map();
for (const f of files) {
  const text = readFileSync(path.join(ROOT, f), "utf8");
  const kind = f.endsWith(".tsx") ? ts.ScriptKind.TSX : f.endsWith(".js") || f.endsWith(".mjs") ? ts.ScriptKind.JS : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, kind);
  const imports = [];
  const exports = [];
  for (const st of sf.statements) {
    if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      const spec = st.moduleSpecifier.text;
      const names = [];
      let typeOnly = ts.isImportDeclaration(st) ? !!st.importClause?.isTypeOnly : st.isTypeOnly;
      const clause = ts.isImportDeclaration(st) ? st.importClause : null;
      if (clause?.name) names.push({ name: "default", local: clause.name.text, type: typeOnly });
      const bindings = ts.isImportDeclaration(st) ? clause?.namedBindings : st.exportClause;
      if (bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))) {
        for (const el of bindings.elements) names.push({ name: (el.propertyName ?? el.name).text, local: el.name.text, type: typeOnly || el.isTypeOnly });
        if (bindings.elements.length && bindings.elements.every((el) => el.isTypeOnly)) typeOnly = true;
      } else if (bindings) names.push({ name: "*", local: bindings.name?.text ?? "*", type: typeOnly });
      else if (!clause && ts.isExportDeclaration(st)) names.push({ name: "*", local: "*", type: typeOnly });
      imports.push({ spec, target: resolveImport(f, spec), names, typeOnly, reexport: ts.isExportDeclaration(st), line: sf.getLineAndCharacterOfPosition(st.getStart()).line + 1 });
      if (ts.isExportDeclaration(st)) for (const n of names) if (n.name !== "*") exports.push({ name: n.local, line: sf.getLineAndCharacterOfPosition(st.getStart()).line + 1 });
      continue;
    }
    const exported = ts.canHaveModifiers(st) && ts.getModifiers(st)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (!exported) {
      if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) for (const el of st.exportClause.elements) exports.push({ name: el.name.text, line: sf.getLineAndCharacterOfPosition(st.getStart()).line + 1 });
      continue;
    }
    const line = sf.getLineAndCharacterOfPosition(st.getStart()).line + 1;
    if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) { if (ts.isIdentifier(d.name)) exports.push({ name: d.name.text, line }); }
    else if (st.name && ts.isIdentifier(st.name)) exports.push({ name: st.name.text, line });
  }
  parsed.set(f, { sf, text, imports, exports, ctx: contextOf(f) });
}

const results = [];
function check(id, title, items) {
  results.push([id, title, items]);
}

// C0: every non-test production file belongs to exactly one context.
check("C0", "files outside every context", files.filter((f) => !isTest(f) && !parsed.get(f).ctx).map((f) => f));

// C1: import direction follows the layer DAG (type-only imports count: they couple the same way).
const c1 = [];
for (const [f, p] of parsed) {
  if (isTest(f) || !p.ctx) continue;
  for (const im of p.imports) {
    if (!im.target) continue;
    if (isTest(im.target)) { c1.push(`${f}:${im.line} production imports test file ${im.target}`); continue; }
    const tc = contextOf(im.target);
    if (!tc || tc[0] === p.ctx[0]) continue;
    const [name, layer] = p.ctx;
    const ok = tc[0] === "platform" ? PLATFORM_USERS.has(name) : layer > tc[1] && name !== "platform";
    if (!ok) c1.push(`${f}:${im.line} ${name}(L${layer}) -> ${tc[0]}(L${tc[1]}) ${im.target}${im.typeOnly ? " [type]" : ""} {${im.names.map((n) => n.name).join(", ")}}`);
  }
}
check("C1", "imports against the layer DAG", c1);

// C2: file-level import cycles among production files (value imports; type-only edges erase at runtime).
const graph = new Map();
for (const [f, p] of parsed) if (!isTest(f)) graph.set(f, p.imports.filter((im) => !im.typeOnly && parsed.has(im.target) && !isTest(im.target)).map((im) => im.target));
const sccs = [];
{
  let index = 0;
  const idx = new Map(), low = new Map(), stack = [], on = new Set();
  const strong = (v) => {
    idx.set(v, index); low.set(v, index); index++; stack.push(v); on.add(v);
    for (const w of graph.get(v) ?? []) {
      if (!idx.has(w)) { strong(w); low.set(v, Math.min(low.get(v), low.get(w))); }
      else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
    }
    if (low.get(v) === idx.get(v)) {
      const comp = [];
      let w;
      do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
      if (comp.length > 1) sccs.push(comp.sort());
    }
  };
  for (const v of graph.keys()) if (!idx.has(v)) strong(v);
}
check("C2", "import cycles (strongly connected file groups)", sccs.map((c) => c.join(" <-> ")));

// C3: hot kernels (*-core.js) import nothing but another pure kernel core (./physics-core.js) and never name THREE.
const c3 = [];
for (const [f, p] of parsed) {
  if (!/-core\.js$/.test(f)) continue;
  for (const im of p.imports) if (im.spec !== "./physics-core.js") c3.push(`${f}:${im.line} imports ${im.spec}`);
  const visit = (n) => { if (ts.isIdentifier(n) && n.text === "THREE") c3.push(`${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} names THREE`); ts.forEachChild(n, visit); };
  visit(p.sf);
}
check("C3", "kernel purity breaks", c3);

// C4: scene-graph-free contexts never name a scene-graph class.
const c4 = [];
for (const [f, p] of parsed) {
  if (isTest(f) || !p.ctx || !SCENE_FREE.has(p.ctx[0])) continue;
  const local = new Map();
  for (const im of p.imports) if (im.spec === "three") for (const n of im.names) local.set(n.local, n.name);
  const visit = (n) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression) && local.get(n.expression.text) === "*" && SCENE_GRAPH.test(n.name.text)) c4.push(`${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} THREE.${n.name.text}`);
    else if (ts.isQualifiedName(n) && ts.isIdentifier(n.left) && local.get(n.left.text) === "*" && SCENE_GRAPH.test(n.right.text)) c4.push(`${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} THREE.${n.right.text}`);
    ts.forEachChild(n, visit);
  };
  visit(p.sf);
  for (const [loc, name] of local) if (name !== "*" && SCENE_GRAPH.test(name)) c4.push(`${f} imports ${name} as ${loc}`);
}
check("C4", "scene-graph names in rule/data contexts", c4);

// C5: exports nobody imports (src/** and scripts/**), and production exports only tests import.
// Route entry modules are consumed by the router.
const importers = new Map(); // target -> name -> Set(from)
const scriptFiles = lsFiles("scripts").filter((f) => /\.(mjs|ts)$/.test(f));
const importSources = [...parsed.values()].flatMap((p) => p.imports.map((im) => ({ ...im, from: p.sf.fileName })));
for (const f of scriptFiles) {
  const sf = ts.createSourceFile(f, readFileSync(path.join(ROOT, f), "utf8"), ts.ScriptTarget.Latest, true);
  for (const st of sf.statements) if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.importClause?.namedBindings && ts.isNamedImports(st.importClause.namedBindings)) {
    importSources.push({ target: resolveImport(f, st.moduleSpecifier.text), names: st.importClause.namedBindings.elements.map((el) => ({ name: (el.propertyName ?? el.name).text })), from: f });
  }
}
for (const im of importSources) {
  if (!im.target) continue;
  const byName = importers.get(im.target) ?? new Map();
  for (const n of im.names) byName.set(n.name, (byName.get(n.name) ?? new Set()).add(im.from));
  importers.set(im.target, byName);
}
const c5 = [];
for (const [f, p] of parsed) {
  if (f.startsWith("src/routes/") || f === "src/router.tsx" || !p.ctx || p.ctx[0] === "platform" || isTest(f)) continue;
  const byName = importers.get(f) ?? new Map();
  if (byName.has("*")) continue;
  const idCount = new Map();
  const visit = (n) => { if (ts.isIdentifier(n) && !ts.isExportSpecifier(n.parent)) idCount.set(n.text, (idCount.get(n.text) ?? 0) + 1); ts.forEachChild(n, visit); };
  visit(p.sf);
  for (const e of p.exports) {
    const from = [...(byName.get(e.name) ?? [])];
    const ownUse = (idCount.get(e.name) ?? 0) > 1;
    if (!from.length) c5.push(`${f}:${e.line} ${e.name} ${ownUse ? "(used in own file: drop `export`)" : "(no use at all)"}`);
    else if (!ownUse && from.every((g) => isTest(g) || g.startsWith("scripts/"))) c5.push(`${f}:${e.line} ${e.name} (only tests/scripts import it: ${from.join(", ")})`);
  }
}
check("C5", "exports with no production importer", c5);

// C6: per-frame entry points allocate nothing and stay on V8's fast path: no new X, .clone(), array or object literals,
// closures, spreads, .push/.unshift (preallocate and write by index), for..of/for..in (indexed loops), try/catch, JSON.
// And, in every non-test game file, no Math.hypot (TurboFan never inlines it, so every call boxes its arguments, and
// the sim must compute the same bits on every browser: kernel/physics-core.js hypot2/hypot3 instead); and in the folders
// that feed the sim, no Math.sin, Math.cos, Math.tan, Math.atan2, Math.asin, Math.acos or Math.atan either (V8 and SpiderMonkey
// round them differently, so a clip replayed in the other browser diverged: kernel/physics-core.js detSin/detCos/
// detAtan2/detAsin/detAcos/detAtan and kernel/det-tan-core.js detTan instead).
const c6 = [];
for (const [f, names] of Object.entries(HOT)) {
  const p = parsed.get(f);
  if (!p) { c6.push(`${f} missing`); continue; }
  const found = new Set();
  const visit = (n, inHot) => {
    let hot = inHot;
    if ((ts.isMethodDeclaration(n) || ts.isFunctionDeclaration(n)) && n.name && names.includes(n.name.getText())) { hot = n.name.getText(); found.add(hot); }
    if (hot) {
      const at = () => `${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${hot}`;
      if (ts.isNewExpression(n)) c6.push(`${at()} new ${n.expression.getText()}`);
      else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
        const m = n.expression.name.text;
        const of = ts.isIdentifier(n.expression.expression) ? n.expression.expression.text : "";
        if (m === "clone") c6.push(`${at()} .clone()`);
        else if (m === "push" || m === "unshift") c6.push(`${at()} .${m}()`);
        else if (of === "JSON") c6.push(`${at()} JSON.${m}`);
      } else if (ts.isArrayLiteralExpression(n)) c6.push(`${at()} array literal`);
      else if (ts.isObjectLiteralExpression(n)) c6.push(`${at()} object literal`);
      else if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) c6.push(`${at()} closure`);
      else if (ts.isSpreadElement(n) || ts.isSpreadAssignment(n)) c6.push(`${at()} spread`);
      else if (ts.isForOfStatement(n) || ts.isForInStatement(n)) c6.push(`${at()} ${ts.isForOfStatement(n) ? "for..of" : "for..in"}`);
      else if (ts.isTryStatement(n)) c6.push(`${at()} try/catch`);
    }
    ts.forEachChild(n, (c) => visit(c, hot));
  };
  visit(p.sf, null);
  for (const n of names) if (!found.has(n)) c6.push(`${f} hot entry ${n} not found (update HOT)`);
}
const SIM_FEEDING = new Set(["kernel", "world", "deform", "vehicle", "contact", "scenes", "ai", "match", "net", "engine"]);
const SIM_BANNED_TRIG = new Set(["sin", "cos", "tan", "atan2", "asin", "acos", "atan"]);
for (const [f, p] of parsed) {
  if (isTest(f) || !f.startsWith("src/game/")) continue;
  const noTrig = p.ctx && SIM_FEEDING.has(p.ctx[0]);
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.expression.getText() === "Math") {
      const fn = n.expression.name.text;
      if (fn === "hypot" || (noTrig && SIM_BANNED_TRIG.has(fn))) c6.push(`${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} Math.${fn}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(p.sf);
}
check("C6", "allocations in per-frame entry points; Math.hypot in game code; Math.sin/cos/tan/atan2/asin/acos/atan in sim folders", c6);

// C7: module-level numeric knobs in sim contexts carry a comment (source or measurement). One comment may
// head a block of consecutive knob lines. An enum series (contiguous consts 0, 1, 2, ...) is not a knob.
const c7 = [];
for (const [f, p] of parsed) {
  if (isTest(f) || !p.ctx || !KNOB_CONTEXTS.has(p.ctx[0])) continue;
  const knobs = [];
  let blockCommented = false;
  let prevEnd = -1;
  for (const st of p.sf.statements) {
    const lead = ts.getLeadingCommentRanges(p.text, st.getFullStart()) ?? [];
    const trail = ts.getTrailingCommentRanges(p.text, st.getEnd()) ?? [];
    const contiguous = prevEnd >= 0 && !/\n\s*\n/.test(p.text.slice(prevEnd, st.getStart()));
    if (!ts.isVariableStatement(st)) { blockCommented = false; prevEnd = -1; continue; }
    blockCommented = lead.length > 0 || (contiguous && blockCommented);
    prevEnd = st.getEnd();
    for (const d of st.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || !/^[A-Z][A-Z0-9_]+$/.test(d.name.text) || !d.initializer) continue;
      const init = d.initializer.getText().replace(/\s+as const$/, "");
      if (!/^[-+*/().\s\d_eE]+$/.test(init) || !/\d/.test(init)) continue;
      knobs.push({ line: p.sf.getLineAndCharacterOfPosition(st.getStart()).line + 1, name: d.name.text, init, ok: blockCommented || trail.length > 0, contiguous });
    }
  }
  for (let i = 0; i < knobs.length; ) {
    let j = i;
    while (j + 1 < knobs.length && knobs[j + 1].contiguous && knobs[j + 1].init === String(j + 1 - i)) j++;
    const enumRun = knobs[i].init === "0" && j > i;
    for (let k = i; k <= j; k++) if (!enumRun && !knobs[k].ok) c7.push(`${f}:${knobs[k].line} ${knobs[k].name} = ${knobs[k].init}`);
    i = enumRun ? j + 1 : i + 1;
  }
}
check("C7", "uncommented numeric knobs", c7);

// C8: size caps (production files, and functions anywhere outside tests).
const c8 = [];
for (const [f, p] of parsed) {
  if (isTest(f) || parsed.get(f).ctx?.[0] === "platform") continue;
  const lines = p.text.split("\n").length;
  if (lines > MAX_FILE_LINES) c8.push(`${f} ${lines} lines (file > ${MAX_FILE_LINES})`);
  const visit = (n) => {
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isConstructorDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n)) && n.body) {
      const a = p.sf.getLineAndCharacterOfPosition(n.getStart()).line, b = p.sf.getLineAndCharacterOfPosition(n.getEnd()).line;
      if (b - a + 1 > MAX_FUNCTION_LINES) c8.push(`${f}:${a + 1} ${ts.isConstructorDeclaration(n) ? "constructor" : (n.name?.getText() ?? "(anonymous)")} ${b - a + 1} lines (function > ${MAX_FUNCTION_LINES})`);
    }
    ts.forEachChild(n, visit);
  };
  visit(p.sf);
}
check("C8", "size caps exceeded", c8);

// C9: tests never deep-compare computed values. A failing deep compare prints and diffs both sides whole (two ~75k-element
// float arrays took one failing assert to 14.7 GB). Computed against computed, typed arrays, buffers and sim state go through
// `firstMismatch` (a failure is three numbers, a tolerance when floats) or field by field, one `expect` each; buffers by
// first-mismatch index + max |diff| or a hash. A `toEqual`-family matcher is fine only against a small literal (at most
// MAX_LITERAL_LEAVES scalars, no spread, no reference). No `node:assert` import in a test.
const DEEP_MATCHERS = new Set(["toEqual", "toStrictEqual", "toMatchObject", "toContainEqual"]);
const MAX_LITERAL_LEAVES = 12;
const scalarLeaves = (n) => {
  if (ts.isStringLiteralLike(n) || ts.isNumericLiteral(n) || n.kind === ts.SyntaxKind.TrueKeyword || n.kind === ts.SyntaxKind.FalseKeyword || n.kind === ts.SyntaxKind.NullKeyword) return 1;
  if (ts.isPrefixUnaryExpression(n) && ts.isNumericLiteral(n.operand)) return 1;
  if (ts.isArrayLiteralExpression(n)) return n.elements.reduce((sum, e) => sum + scalarLeaves(e), 0);
  if (ts.isObjectLiteralExpression(n)) return n.properties.reduce((sum, pr) => sum + (ts.isPropertyAssignment(pr) ? scalarLeaves(pr.initializer) : Infinity), 0);
  return Infinity;
};
const c9 = [];
for (const [f, p] of parsed) {
  if (!isTest(f) || (f.startsWith("src/lib/") && !f.startsWith("src/lib/multiplayer/"))) continue;
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && DEEP_MATCHERS.has(n.expression.name.text) && !(n.arguments[0] && scalarLeaves(n.arguments[0]) <= MAX_LITERAL_LEAVES)) {
      c9.push(`${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.expression.name.text}(${n.arguments[0]?.getText().slice(0, 50) ?? ""})`);
    }
    if (ts.isImportDeclaration(n) && /^node:assert(\/strict)?$/.test(n.moduleSpecifier.text)) {
      c9.push(`${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} import of ${n.moduleSpecifier.text}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(p.sf);
}
check("C9", "test deep compares and node:assert imports", c9);

// C10: no module-level mutable bindings in production game/UI code. State lives on an object the engine owns
// (a second engine, a test or a replay must not inherit it). `let` and `var` at module scope count.
const c10 = [];
for (const [f, p] of parsed) {
  if (isTest(f) || !p.ctx || p.ctx[0] === "platform") continue;
  for (const st of p.sf.statements) {
    if (!ts.isVariableStatement(st) || st.declarationList.flags & ts.NodeFlags.Const) continue;
    for (const d of st.declarationList.declarations) c10.push(`${f}:${p.sf.getLineAndCharacterOfPosition(d.getStart()).line + 1} ${d.name.getText()}`);
  }
}
check("C10", "module-level mutable bindings", c10);

// C11: no `implements` in game code, tests included (owner, 10-05). It re-declares a shape and lets each class
// re-implement the same logic; shared logic lives in a base class the others extend.
const c11 = [];
for (const [f, p] of parsed) {
  if (!f.startsWith("src/game/")) continue;
  const visit = (n) => {
    if (ts.isHeritageClause(n) && n.token === ts.SyntaxKind.ImplementsKeyword) {
      c11.push(`${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} ${n.parent.name?.text ?? "class"} ${n.getText()}`);
    }
    ts.forEachChild(n, visit);
  };
  visit(p.sf);
}
check("C11", "implements clauses in game code", c11);

// C12/C13: one place for every magic string and number (owner, 10-07). A name, id, storage or query key, part
// name, or a tuning value typed in 2+ places drifts silently; it lives in the owning folder's constants.ts (or the
// one file that owns the concern) and everyone else imports it. Both checks ratchet from today's count.
const PLATFORM_WORDS = new Set([
  // DOM / browser events and values
  "keydown", "keyup", "message", "hashchange", "popstate", "pagehide", "pointerdown", "pointerup", "pointermove", "pointercancel",
  "pointerlockchange", "pointerlockerror", "mousemove", "fullscreenchange", "webkitfullscreenchange", "languagechange",
  "visibilitychange", "resize", "blur", "focus", "click", "error", "load", "change", "input", "contextmenu", "wheel", "copy",
  "cut", "paste", "connected", "connecting", "standard", "stylesheet", "preconnect", "rel", "navigate", "same-origin", "include",
  "gamepadconnected", "gamepaddisconnected", "webglcontextrestored", "http:", "https:", "module",
  // canvas / three.js
  "position", "uv", "uv1", "color", "normal", "index", "2d", "canvas", "YXZ", "WEBGL_debug_renderer_info", "EXT_disjoint_timer_query_webgl2", "div", "textarea", "button", "dispose",
  // Web Audio biquad filter types
  "peaking",
  // HTTP / encodings
  "GET", "POST", "PUT", "DELETE", "content-type", "application/json", "accept", "cookie", "set-cookie", "host", "cache-control",
  "no-store", "x-forwarded-host", "Authorization", "origin", "localhost", "utf8", "utf-8", "sha256", "base64", "base64url", "hex",
  "deflate-raw", "SHA-256",
  // language / library vocabulary
  "none", "auto", "hidden", "center", "left", "right", "top", "bottom", "middle", "string", "number", "boolean", "object", "function",
  "undefined", "custom", "default", "id", "name", "type", "value", "key", "width", "height", "length", "min", "max", "step", "on", "off",
  "true", "false", "null",
]);
const KEY_CODE = /^(Key[A-Z]|Arrow[A-Z][a-z]+|Digit\d|Enter|Escape|Space|Tab|(Shift|Control|Alt)(Left|Right)|Backspace)$/;
const ID_SHAPE = /^[A-Za-z_#/][A-Za-z0-9_.\-:/#]*$/; // an id, key or name; sentences (UI copy) have spaces and fall out
const UI_LABEL = /^[A-Z][a-z]+([ -][A-Za-z]+)*$/;
const TRIVIAL = new Set([
  "0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "20", "24", "30", "32", "60", "64", "90",
  "100", "128", "180", "255", "256", "360", "512", "1000", "1024", "0.5", "0.25", "0.75", "1.5", "0.1", "0.01", "0.001", "16777215",
]);
const APPEARANCE = /^(roughness|metalness|opacity|color|emissive\w*|specular\w*|shininess|intensity|fog\w*|sky|ambient|clearcoat\w*|transmission|ior|thickness|alphaTest|sheen\w*|envMapIntensity|toneMappingExposure)$/;
const SHORT_KNOBS = new Set(["dt", "hx", "hy", "hz"]);
const GENERIC_NAME = /^(min|max|low|high|from|to|len|len2|sum|tmp|val|value|num|count|size|idx|index|key|id|status)$/;
const enclosingStatement = (n) => {
  let c = n.parent;
  while (c && !ts.isStatement(c)) c = c.parent;
  return c;
};
const underJsxAttribute = (n) => {
  for (let c = n.parent; c && !ts.isStatement(c); c = c.parent) if (ts.isJsxAttribute(c)) return true;
  return false;
};
// What a string handed to a call is checked against. When the callee is declared here (the calling file's own declaration
// wins, else any under that name) with a non-`string` parameter type (`keyof X`, a union), tsc rejects a typo: the argument
// is pinned. A library call is trusted for a union member (zod `.default("x")`) except the platform's string-keyed lookups
// (`startsWith`, `getObjectByName`, `Map.get` ...), where a typo is silent whatever the argument's type.
const SILENT_SINKS = new Set(["startsWith", "endsWith", "includes", "indexOf", "getObjectByName", "getObjectByProperty", "get", "has", "set", "delete", "getItem", "setItem", "removeItem", "getAttribute", "setAttribute", "getElementById", "querySelector", "querySelectorAll", "getExtension", "push", "add", "append"]);
const paramLists = new Map(); // callee name -> { file, parameters } of every function, method or constructor declared under it
const calleeOf = (n) => {
  const call = n.parent;
  if (!(ts.isCallExpression(call) || ts.isNewExpression(call)) || !call.arguments?.includes(n) || call.typeArguments?.length) return null;
  const name = ts.isIdentifier(call.expression) ? call.expression.text : ts.isPropertyAccessExpression(call.expression) ? call.expression.name.text : null;
  if (!name) return null;
  const i = call.arguments.indexOf(n);
  const untyped = (d) => {
    const t = d.ps[i]?.type?.kind;
    return t === undefined || t === ts.SyntaxKind.StringKeyword || t === ts.SyntaxKind.AnyKeyword || t === ts.SyntaxKind.UnknownKeyword;
  };
  const decls = paramLists.get(name) ?? [];
  const here = decls.filter((d) => d.f === n.getSourceFile().fileName);
  const own = here.length ? here : decls;
  return { declared: own.length > 0, untyped: own.some(untyped), silent: SILENT_SINKS.has(name) };
};
const pinnedByCall = (n) => {
  const c = calleeOf(n);
  return c !== null && c.declared && !c.untyped;
};
const silentArgument = (n) => {
  const c = calleeOf(n);
  return c !== null && (c.declared ? c.untyped : c.silent);
};
const isClassHelperArgument = (n) => ts.isCallExpression(n.parent) && ts.isIdentifier(n.parent.expression) && ["cn", "cva"].includes(n.parent.expression.text);
const isIndexArithmetic = (n) => {
  for (let c = n.parent, prev = n; c && !ts.isStatement(c); prev = c, c = c.parent) if (ts.isElementAccessExpression(c) && c.argumentExpression === prev) return true;
  return false;
};
// The identifier a number is bound to: `name: 0.35`, `const name = 0.35`, `name < 0.35`, `x * 0.35` (-> the other operand).
const knobName = (lit) => {
  let n = lit;
  if (ts.isPrefixUnaryExpression(n.parent)) n = n.parent;
  const c = n.parent;
  if (ts.isPropertyAssignment(c) || ts.isPropertyDeclaration(c) || ts.isVariableDeclaration(c) || ts.isParameter(c) || ts.isBindingElement(c)) return c.name.getText();
  if (ts.isBinaryExpression(c)) {
    const other = c.left === n ? c.right : c.left;
    if (ts.isIdentifier(other)) return other.text;
    if (ts.isPropertyAccessExpression(other)) return other.name.text;
  }
  return null;
};
// Scope: the game, its components and the multiplayer relay. The rest of `src/lib` is platform template code, as in C9.
const inMagicScope = (f) => !isTest(f) && (!f.startsWith("src/lib/") || f.startsWith("src/lib/multiplayer/"));
const unionMembers = new Set(); // a value some string-literal union type pins: tsc catches a typo in a typed position
for (const [f, p] of parsed) {
  if (!inMagicScope(f)) continue;
  const visit = (n) => {
    if (ts.isLiteralTypeNode(n) && ts.isStringLiteral(n.literal)) unionMembers.add(n.literal.text);
    const bound = (ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n)) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer)) ? n.initializer : null;
    const fn = ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isMethodSignature(n) ? n : bound;
    if (fn && n.name && ts.isIdentifier(n.name)) paramLists.set(n.name.text, [...(paramLists.get(n.name.text) ?? []), { f, ps: fn.parameters }]);
    if (ts.isClassDeclaration(n) && n.name) for (const m of n.members) if (ts.isConstructorDeclaration(m)) paramLists.set(n.name.text, [...(paramLists.get(n.name.text) ?? []), { f, ps: m.parameters }]);
    ts.forEachChild(n, visit);
  };
  visit(p.sf);
}
const strGroups = new Map();
const numGroups = new Map();
// A sim step or frame rate is written once, in a `constants.ts` (`FINE_HZ`, `SLICES_PER_STEP`, `QUIET_HZ`, `FRAME_HZ`, or a named rate beside its knob);
// every other site, tests and test-utils included, imports the constant it MEANS: `1 / FRAME_HZ` for a display frame, `1 / FINE_HZ` for the fine slice,
// `1 / QUIET_HZ` for the quiet step, or a named in-file constant (with its why) for a deliberately pinned other rate. A bare `1 / 80`, `1 / 240`,
// `1 / 60`, `1 / 90`, `1 / 120` or `1 / 270`, or one of their decimal forms (`0.0125`), outside a constants file is a second copy that goes stale when the rate moves.
const TIMING_RATES = new Set(["60", "80", "90", "120", "240", "270"]);
const TIMING_DECIMAL = /^0?\.(0125|016[67]\d{0,6}|0111\d{0,6}|0083\d{0,6}|0041[67]\d{0,6}|0037\d{0,6})$/;
const rateLiterals = [];
for (const [f, p] of parsed) {
  const magic = inMagicScope(f);
  const ratesNamedHere = f.endsWith("/constants.ts");
  const where = (n) => `${f}:${p.sf.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const visit = (n) => {
    const bareRate = !ratesNamedHere && ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.SlashToken && ts.isNumericLiteral(n.left) && n.left.text === "1" && ts.isNumericLiteral(n.right) && TIMING_RATES.has(n.right.text);
    if (bareRate || (!ratesNamedHere && ts.isNumericLiteral(n) && TIMING_DECIMAL.test(n.text))) rateLiterals.push(`${where(n)} ${n.getText()} (a step or frame rate: import the constant it means: 1 / FRAME_HZ a display frame, 1 / FINE_HZ the fine slice, 1 / QUIET_HZ the quiet step, or a named in-file constant with its why)`);
    if (!magic) {
      if (!bareRate) ts.forEachChild(n, visit);
      return;
    }
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      const v = n.text;
      const st = enclosingStatement(n);
      const exempt = !st || ts.isImportDeclaration(st) || ts.isExportDeclaration(st) || ts.isLiteralTypeNode(n.parent) || ts.isEnumMember(n.parent) ||
        underJsxAttribute(n) || isClassHelperArgument(n) || v.length < 2 || !ID_SHAPE.test(v) || PLATFORM_WORDS.has(v) || KEY_CODE.test(v) || UI_LABEL.test(v) ||
        pinnedByCall(n) || (unionMembers.has(v) && !silentArgument(n));
      if (!exempt) strGroups.set(v, [...(strGroups.get(v) ?? []), where(n)]);
    } else if (ts.isNumericLiteral(n)) {
      const name = knobName(n);
      const v = (ts.isPrefixUnaryExpression(n.parent) && n.parent.operator === ts.SyntaxKind.MinusToken ? "-" : "") + n.text;
      const knob = name && (name.length >= 3 || SHORT_KNOBS.has(name)) && !GENERIC_NAME.test(name) && !APPEARANCE.test(name) && !/_IDX$/.test(name);
      if (knob && !TRIVIAL.has(n.text) && !isIndexArithmetic(n)) {
        const key = `${v} @ ${name}`;
        const g = numGroups.get(key) ?? [];
        g.push({ f, at: where(n) });
        numGroups.set(key, g);
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(p.sf);
}
const c12 = [];
for (const [v, at] of strGroups) if (at.length > 1) for (const w of at) c12.push(`${w} "${v}" ×${at.length}`);
check("C12", "id-like string literals repeated in production code (one constant, imported)", c12);
const c13 = [...rateLiterals];
// W5: the per-car style tables are one data table split a car per file; a value only they repeat is two rows alike.
const STYLE_TABLES = "src/game/vehicle/car-styles/";
for (const [key, g] of numGroups) {
  if (new Set(g.map((o) => o.f)).size < 2 || g.every((o) => o.f.startsWith(STYLE_TABLES))) continue;
  for (const o of g) c13.push(`${o.at} ${key} ×${g.length}`);
}
check("C13", "named numeric knobs repeated across files, and step/frame rate literals anywhere (one constant, imported)", c13);

// Size caps (C8) are listed but never fail the ratchet: the owner treats splitting files as clean-up paperwork after
// the lanes settle (10-05), not a merge blocker.
const REPORT_ONLY = new Set(["C8"]);
let total = 0;
let over = 0;
for (const [id, title, items] of results) {
  total += items.length;
  const cap = CAPS?.[id] ?? 0;
  const reportOnly = REPORT_ONLY.has(id);
  if (CAPS && !reportOnly && items.length > cap) over++;
  const note = reportOnly ? "  report only" : !CAPS || items.length === cap ? "" : items.length > cap ? `  ABOVE cap ${cap}` : `  below cap ${cap}: lower it in scripts/boundary-caps.json`;
  console.log(`${id} ${String(items.length).padStart(4)}  ${title}${note}`);
  if (LIST) for (const it of items) console.log(`       ${it}`);
}
console.log(`total ${total}`);
process.exitCode = (CAPS ? over : total) ? 1 : 0;
