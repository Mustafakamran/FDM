import { describe, it, expect } from "vitest";
import { zipSync, gzipSync, strToU8 } from "fflate";
import { parseProject, timecode } from "./project";

const enc = (s: string) => strToU8(s);

// --- DaVinci Resolve (.drp: a zip of XML) -------------------------------------------------------
const drpSeq = `<?xml version="1.0"?>
<Sm2SequenceContainer DbId="c1">
 <VideoTrackVec><Element><Sm2TiTrack DbId="t1"><Type>0</Type><Sequence>SEQ1</Sequence><Items>
  <Element><Sm2TiVideoClip DbId="v1"><Name>A001_C001.mov</Name><Start>0</Start><Duration>48</Duration><In>10</In><MediaFilePath>/Volumes/X/A001_C001.mov</MediaFilePath></Sm2TiVideoClip></Element>
  <Element><Sm2TiVideoClip DbId="v2"><Name>A001_C002.mov</Name><Start>48|0060fdd54ac9ea3f</Start><Duration>24|00800aa8d4dac43f</Duration><In>0</In><MediaFilePath>/Volumes/X/A001_C002.mov</MediaFilePath></Sm2TiVideoClip></Element>
 </Items></Sm2TiTrack></Element></VideoTrackVec>
 <AudioTrackVec><Element><Sm2TiTrack DbId="t2"><Type>1</Type><Sequence>SEQ1</Sequence><Items>
  <Element><Sm2TiAudioClip DbId="a1"><Name>Song.wav</Name><Start>0</Start><Duration>72</Duration><In>0</In><MediaFilePath>/Volumes/X/Song.wav</MediaFilePath></Sm2TiAudioClip></Element>
 </Items></Sm2TiTrack></Element></AudioTrackVec>
</Sm2SequenceContainer>`;
const drpPool = `<?xml version="1.0"?>
<Sm2MpFolder DbId="f1"><Sm2MpTimelineClip DbId="tc1"><Name>Wedding Film v3</Name>
 <TimelineSharedHandle><Sm2Timeline DbId="tl1"><Name>Wedding Film v3</Name><Sequence><Sm2Sequence DbId="SEQ1">
  <FrameRate>00000000000038400000000000000000</FrameRate><Resolution>00000000000007800000000000000438</Resolution>
 </Sm2Sequence></Sequence></Sm2Timeline></TimelineSharedHandle></Sm2MpTimelineClip></Sm2MpFolder>`;

// --- Premiere (.prproj: gzipped XML object graph) ----------------------------------------------
const TPS = 254016000000; // ticks per second
const prXml = `<?xml version="1.0"?><PremiereData>
<Sequence ObjectUID="S1"><TrackGroups><TrackGroup Index="0"><Second ObjectRef="10"/></TrackGroup><TrackGroup Index="1"><Second ObjectRef="11"/></TrackGroup></TrackGroups><Name>Highlight Film</Name></Sequence>
<VideoTrackGroup ObjectID="10"><TrackGroup><Tracks><Track Index="0" ObjectURef="VT1"/></Tracks><FrameRate>${TPS / 25}</FrameRate></TrackGroup><FrameRect>0,0,3840,2160</FrameRect></VideoTrackGroup>
<AudioTrackGroup ObjectID="11"><TrackGroup><Tracks><Track Index="0" ObjectURef="AT1"/></Tracks></TrackGroup></AudioTrackGroup>
<VideoClipTrack ObjectUID="VT1"><ClipTrack><ClipItems><TrackItems><TrackItem Index="0" ObjectRef="20"/><TrackItem Index="1" ObjectRef="21"/></TrackItems></ClipItems></ClipTrack></VideoClipTrack>
<AudioClipTrack ObjectUID="AT1"><ClipTrack><ClipItems><TrackItems><TrackItem Index="0" ObjectRef="22"/></TrackItems></ClipItems></ClipTrack></AudioClipTrack>
<VideoClipTrackItem ObjectID="20"><ClipTrackItem><TrackItem><End>${TPS * 2}</End></TrackItem><SubClip ObjectRef="30"/></ClipTrackItem></VideoClipTrackItem>
<VideoClipTrackItem ObjectID="21"><ClipTrackItem><TrackItem><Start>${TPS * 2}</Start><End>${TPS * 5}</End></TrackItem><SubClip ObjectRef="31"/></ClipTrackItem></VideoClipTrackItem>
<AudioClipTrackItem ObjectID="22"><ClipTrackItem><TrackItem><End>${TPS * 5}</End></TrackItem><SubClip ObjectRef="32"/></ClipTrackItem></AudioClipTrackItem>
<SubClip ObjectID="30"><Name>C0001.MP4</Name></SubClip>
<SubClip ObjectID="31"><Name>C0002.MP4</Name></SubClip>
<SubClip ObjectID="32"><Name>Music.mp3</Name></SubClip>
</PremiereData>`;

// --- Final Cut Pro (.fcpxml) -------------------------------------------------------------------
const fcpxml = `<?xml version="1.0" encoding="UTF-8"?>
<fcpxml version="1.10"><resources>
 <format id="r1" frameDuration="100/2500s" width="1920" height="1080"/>
 <asset id="r2" name="Interview" src="file:///Volumes/X/Interview.mov"/>
 <asset id="r3" name="Broll" src="file:///Volumes/X/Broll.mov"/>
</resources><library><event name="Day 1"><project name="Promo Cut"><sequence format="r1" duration="10s">
 <spine>
  <asset-clip ref="r2" name="Interview" offset="0s" start="3600s" duration="6s">
   <asset-clip ref="r3" name="Broll" lane="1" offset="3602s" start="0s" duration="2s"/>
  </asset-clip>
  <gap name="Gap" offset="6s" duration="1s"/>
  <title name="End card" offset="7s" duration="3s"/>
 </spine>
</sequence></project></event></library></fcpxml>`;

// --- Premiere / Resolve XML (xmeml) ------------------------------------------------------------
const xmeml = `<?xml version="1.0"?><xmeml version="5"><sequence><name>Export Seq</name>
 <rate><timebase>24</timebase></rate><duration>96</duration>
 <media><video><format><samplecharacteristics><width>1920</width><height>1080</height></samplecharacteristics></format>
  <track><clipitem id="c1"><name>Shot 1</name><start>0</start><end>48</end><in>0</in><out>48</out><file id="f1"><pathurl>file://localhost/Volumes/X/Shot1.mov</pathurl></file></clipitem>
   <transitionitem><start>40</start><end>56</end></transitionitem>
   <clipitem id="c2"><name>Shot 2</name><start>48</start><end>96</end><in>10</in><out>58</out><file id="f2"/></clipitem></track>
 </video><audio><track><clipitem id="c3"><name>VO</name><start>0</start><end>96</end><in>0</in><out>96</out></clipitem></track></audio></media>
</sequence></xmeml>`;

describe("parseProject", () => {
  it("reads a DaVinci Resolve .drp", async () => {
    const zip = zipSync({ "project.xml": enc("<SM_Project/>"), "MediaPool/Master/MpFolder.xml": enc(drpPool), "SeqContainer/c1.xml": enc(drpSeq) });
    const p = await parseProject("Wedding.drp", zip);
    expect(p.app).toBe("DaVinci Resolve");
    expect(p.timelines).toHaveLength(1);
    const t = p.timelines[0];
    expect(t).toMatchObject({ name: "Wedding Film v3", fps: 24, width: 1920, height: 1080, duration: 72 });
    expect(t.tracks.map((k) => `${k.kind}:${k.clips.length}`)).toEqual(["video:2", "audio:1"]);
    expect(t.tracks[0].clips[1]).toMatchObject({ name: "A001_C002.mov", start: 48, duration: 24, path: "/Volumes/X/A001_C002.mov" });
    expect(p.media.map((m) => m.path)).toContain("/Volumes/X/Song.wav");
  });

  it("reads a Premiere .prproj", async () => {
    const p = await parseProject("Film.prproj", gzipSync(enc(prXml)));
    expect(p.app).toBe("Premiere Pro");
    const t = p.timelines[0];
    expect(t).toMatchObject({ name: "Highlight Film", fps: 25, width: 3840, height: 2160 });
    expect(t.tracks[0].clips.map((c) => [c.name, c.start, c.duration])).toEqual([
      ["C0001.MP4", 0, 50],
      ["C0002.MP4", 50, 75],
    ]);
    expect(t.tracks[1]).toMatchObject({ kind: "audio" });
    expect(t.duration).toBe(125);
  });

  it("reads a Final Cut Pro .fcpxml with connected clips on their own lane", async () => {
    const p = await parseProject("Promo.fcpxml", enc(fcpxml));
    expect(p.app).toBe("Final Cut Pro");
    const t = p.timelines[0];
    expect(t).toMatchObject({ name: "Promo Cut", fps: 25, width: 1920, height: 1080 });
    const main = t.tracks.find((k) => k.name === "Storyline")!;
    expect(main.clips.map((c) => [c.name, c.start, c.duration])).toEqual([
      ["Interview", 0, 150],
      ["End card", 175, 75],
    ]);
    const lane1 = t.tracks.find((k) => k.name === "Lane 1")!;
    // Connected at 3602s inside a clip that starts at 3600s source time and sits at 0 on the timeline.
    expect(lane1.clips[0]).toMatchObject({ name: "Broll", start: 50, duration: 50, path: "/Volumes/X/Broll.mov" });
  });

  it("reads a Premiere / Resolve XML export, skipping transitions", async () => {
    const p = await parseProject("export.xml", enc(xmeml));
    expect(p.app).toBe("Final Cut Pro 7 XML");
    const t = p.timelines[0];
    expect(t).toMatchObject({ name: "Export Seq", fps: 24, duration: 96 });
    expect(t.tracks[0].clips.map((c) => c.name)).toEqual(["Shot 1", "Shot 2"]);
    expect(t.tracks[0].clips[0].path).toBe("/Volumes/X/Shot1.mov");
    expect(t.tracks[1]).toMatchObject({ kind: "audio" });
  });

  it("says when an XML isn't a timeline", async () => {
    await expect(parseProject("data.xml", enc("<config><a/></config>"))).rejects.toThrow(/timeline/);
  });
});

describe("timecode", () => {
  it("formats frames as HH:MM:SS:FF", () => {
    expect(timecode(0, 24)).toBe("00:00:00:00");
    expect(timecode(24 * 3661 + 5, 24)).toBe("01:01:01:05");
    expect(timecode(30, 29.97)).toBe("00:00:01:00");
  });
});
