"""macOS rusage_info_v2. Only the Electron PIDs from this isolated launch."""
import ctypes as c
import json
import sys

lib = c.CDLL('/usr/lib/libproc.dylib')
lib.proc_pid_rusage.argtypes = [c.c_int, c.c_int, c.c_void_p]
rows = {}
for pid in sys.argv[1:]:
    # 16-byte UUID then 18 uint64 fields (sys/resource.h, RUSAGE_INFO_V2).
    data = (c.c_uint64 * 20)()
    if lib.proc_pid_rusage(int(pid), 2, c.byref(data)) == 0:
        rows[pid] = dict(physicalBytes=data[9], start=data[10],
                         diskReadBytes=data[18], diskWriteBytes=data[19])
print(json.dumps(rows))
