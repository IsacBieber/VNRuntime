import java.io.*;
import java.nio.file.*;
import local.vnruntime.host.Core;

public final class BridgeProbe {
    public static void main(String[] args) throws Exception {
        byte[] program = Files.readAllBytes(Paths.get(args[0]));
        try (Core core = new Core();
             BufferedReader input = new BufferedReader(new InputStreamReader(System.in, "UTF-8"))) {
            if (core.activate(program) != 0 || core.activate(new byte[] {1, 2}) == 0)
                throw new AssertionError();
            for (String line; (line = input.readLine()) != null;) {
                String[] cmd = line.split(" ");
                int status = 0;
                String extra = "";
                switch (cmd[0]) {
                case "event":
                    status = core.step(Integer.parseInt(cmd[1]), Integer.parseInt(cmd[2]),
                                       Integer.parseInt(cmd[3]));
                    break;
                case "save":
                    extra = core.capture();
                    break;
                case "load":
                    status = core.install(cmd[1]);
                    break;
                case "validate":
                    status = core.validate(cmd[1]);
                    break;
                case "log":
                    extra = core.read(true);
                    break;
                case "status":
                    break;
                default:
                    throw new IllegalArgumentException(cmd[0]);
                }
                System.out.println("{\"status\":" + status + ",\"words\":[" + core.read(false) +
                                   "],\"extra\":\"" + extra + "\"}");
            }
        }
    }
}
