using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    [PreserveSig] int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object ppInterface);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice ppEndpoint);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumerator { }

[Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient {
    [PreserveSig] int Initialize(int ShareMode, uint StreamFlags, long hnsBufferDuration, long hnsPeriodicity, IntPtr pFormat, IntPtr AudioSessionGuid);
    [PreserveSig] int GetBufferSize(out uint pNumBufferFrames);
    [PreserveSig] int GetStreamLatency(out long phnsLatency);
    [PreserveSig] int GetCurrentPadding(out uint pNumPaddingFrames);
    [PreserveSig] int IsFormatSupported(int ShareMode, IntPtr pFormat, out IntPtr ppClosestMatch);
    [PreserveSig] int GetMixFormat(out IntPtr ppDeviceFormat);
    [PreserveSig] int GetDevicePeriod(out long phnsDefaultDevicePeriod, out long phnsMinimumDevicePeriod);
    [PreserveSig] int Start();
    [PreserveSig] int Stop();
    [PreserveSig] int Reset();
    [PreserveSig] int SetEventHandle(IntPtr eventHandle);
    [PreserveSig] int GetService(ref Guid riid, [MarshalAs(UnmanagedType.IUnknown)] out object ppv);
}

[Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient {
    [PreserveSig] int GetBuffer(out IntPtr ppData, out uint pNumFramesToRead, out uint pdwFlags, out ulong pu64DevicePosition, out ulong pu64QPCPosition);
    [PreserveSig] int ReleaseBuffer(uint NumFramesRead);
    [PreserveSig] int GetNextPacketSize(out uint pNumFramesInNextPacket);
}

[Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioRenderClient {
    [PreserveSig] int GetBuffer(uint NumFramesRequested, out IntPtr ppData);
    [PreserveSig] int ReleaseBuffer(uint NumFramesWritten, uint dwFlags);
}

class StreamRecorder {
    static Guid IID_IAudioClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
    static Guid IID_IAudioCaptureClient = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
    static Guid IID_IAudioRenderClient = new Guid("F294ACFC-3146-4483-A7BF-ADDCA7C260E2");

    public static Thread StartCapture(int dataFlow, uint streamFlags, string outWavPath, out bool ok) {
        ok = false;
        try {
            var enumerator = (IMMDeviceEnumerator)new MMDeviceEnumerator();
            IMMDevice device;
            if (enumerator.GetDefaultAudioEndpoint(dataFlow, 0, out device) != 0 || device == null) return null;

            object objClient;
            if (device.Activate(ref IID_IAudioClient, 23, IntPtr.Zero, out objClient) != 0 || objClient == null) return null;
            var client = (IAudioClient)objClient;

            IntPtr fmtPtr;
            if (client.GetMixFormat(out fmtPtr) != 0 || fmtPtr == IntPtr.Zero) return null;

            short channels = Marshal.ReadInt16(fmtPtr, 2);
            int sampleRate = Marshal.ReadInt32(fmtPtr, 4);
            int avgBytesPerSec = Marshal.ReadInt32(fmtPtr, 8);
            short blockAlign = Marshal.ReadInt16(fmtPtr, 12);
            short bitsPerSample = Marshal.ReadInt16(fmtPtr, 14);
            short cbSize = Marshal.ReadInt16(fmtPtr, 16);
            int fmtChunkSize = 18 + cbSize;
            byte[] fmtBytes = new byte[fmtChunkSize];
            Marshal.Copy(fmtPtr, fmtBytes, 0, fmtChunkSize);

            if (client.Initialize(0, streamFlags, 10000000, 0, fmtPtr, IntPtr.Zero) != 0) return null;

            object objCap;
            if (client.GetService(ref IID_IAudioCaptureClient, out objCap) != 0 || objCap == null) return null;
            var cap = (IAudioCaptureClient)objCap;

            // If loopback, keep a silent render stream alive so Windows pushes loopback packets even during silence
            IAudioClient silentClient = null;
            IAudioRenderClient silentRender = null;
            uint silentBufSize = 0;
            if (dataFlow == 0) {
                object objSilent;
                if (device.Activate(ref IID_IAudioClient, 23, IntPtr.Zero, out objSilent) == 0 && objSilent != null) {
                    silentClient = (IAudioClient)objSilent;
                    IntPtr sFmt;
                    if (silentClient.GetMixFormat(out sFmt) == 0 && silentClient.Initialize(0, 0, 10000000, 0, sFmt, IntPtr.Zero) == 0) {
                        silentClient.GetBufferSize(out silentBufSize);
                        object objRen;
                        if (silentClient.GetService(ref IID_IAudioRenderClient, out objRen) == 0 && objRen != null) {
                            silentRender = (IAudioRenderClient)objRen;
                            IntPtr pBuf;
                            if (silentRender.GetBuffer(silentBufSize, out pBuf) == 0) {
                                silentRender.ReleaseBuffer(silentBufSize, 2); // AUDCLNT_BUFFERFLAGS_SILENT = 2
                            }
                            silentClient.Start();
                        }
                    }
                }
            }

            if (client.Start() != 0) return null;
            ok = true;

            Thread t = new Thread(() => {
                using (var fs = new FileStream(outWavPath, FileMode.Create, FileAccess.Write, FileShare.Read))
                using (var bw = new BinaryWriter(fs)) {
                    bw.Write(System.Text.Encoding.ASCII.GetBytes("RIFF"));
                    bw.Write((uint)0);
                    bw.Write(System.Text.Encoding.ASCII.GetBytes("WAVE"));
                    bw.Write(System.Text.Encoding.ASCII.GetBytes("fmt "));
                    bw.Write((uint)fmtChunkSize);
                    bw.Write(fmtBytes);
                    bw.Write(System.Text.Encoding.ASCII.GetBytes("data"));
                    long dataSizePos = fs.Position;
                    bw.Write((uint)0);

                    long totalBytes = 0;
                    byte[] zeroBuf = new byte[blockAlign * 4800];
                    while (Program.Running) {
                        if (silentRender != null && silentClient != null) {
                            uint pad;
                            if (silentClient.GetCurrentPadding(out pad) == 0 && silentBufSize > pad) {
                                uint avail = silentBufSize - pad;
                                IntPtr pB;
                                if (silentRender.GetBuffer(avail, out pB) == 0) {
                                    silentRender.ReleaseBuffer(avail, 2);
                                }
                            }
                        }

                        uint packetSize = 0;
                        cap.GetNextPacketSize(out packetSize);
                        if (packetSize == 0) {
                            Thread.Sleep(5);
                            continue;
                        }
                        while (packetSize > 0) {
                            IntPtr pData;
                            uint frames;
                            uint flags;
                            ulong devPos, qpcPos;
                            if (cap.GetBuffer(out pData, out frames, out flags, out devPos, out qpcPos) != 0) break;
                            int bytes = (int)frames * blockAlign;
                            if (bytes > 0) {
                                if ((flags & 2) != 0) { // AUDCLNT_BUFFERFLAGS_SILENT
                                    int rem = bytes;
                                    while (rem > 0) {
                                        int chunk = Math.Min(rem, zeroBuf.Length);
                                        bw.Write(zeroBuf, 0, chunk);
                                        rem -= chunk;
                                    }
                                } else {
                                    byte[] tmp = new byte[bytes];
                                    Marshal.Copy(pData, tmp, 0, bytes);
                                    bw.Write(tmp);
                                }
                                totalBytes += bytes;
                            }
                            cap.ReleaseBuffer(frames);
                            cap.GetNextPacketSize(out packetSize);
                        }
                    }

                    client.Stop();
                    if (silentClient != null) silentClient.Stop();

                    fs.Seek(dataSizePos, SeekOrigin.Begin);
                    bw.Write((uint)Math.Min(uint.MaxValue, totalBytes));
                    fs.Seek(4, SeekOrigin.Begin);
                    bw.Write((uint)Math.Min(uint.MaxValue, fs.Length - 8));
                    bw.Flush();
                }
            });
            t.IsBackground = false;
            t.Start();
            return t;
        } catch {
            return null;
        }
    }
}

class Program {
    public static volatile bool Running = true;
    static int Main(string[] args) {
        if (args.Length < 2) {
            Console.Error.WriteLine("Usage: wasapi-rec.exe <loopback.wav> <mic.wav> [stopFlagFile]");
            return 1;
        }
        string loopPath = args[0];
        string micPath = args[1];
        string stopFile = args.Length >= 3 ? args[2] : null;

        Console.CancelKeyPress += (s, e) => { e.Cancel = true; Running = false; };

        bool okLoop = false, okMic = false;
        Thread tLoop = StreamRecorder.StartCapture(0, 0x00020000, loopPath, out okLoop);
        Thread tMic = StreamRecorder.StartCapture(1, 0, micPath, out okMic);

        if (!okLoop && !okMic) {
            Console.Error.WriteLine("ERROR: No audio endpoints available");
            return 2;
        }
        Console.WriteLine("READY loopback=" + okLoop + " mic=" + okMic);
        Console.Out.Flush();

        while (Running) {
            if (stopFile != null && File.Exists(stopFile)) {
                Running = false;
                break;
            }
            Thread.Sleep(100);
        }

        if (tLoop != null) tLoop.Join(3000);
        if (tMic != null) tMic.Join(3000);
        Console.WriteLine("STOPPED");
        return 0;
    }
}
