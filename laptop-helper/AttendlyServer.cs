using System.Net;
using System.Net.Http.Headers;
using System.Text;
using System.Web.Script.Serialization;

namespace Attendly.LaptopHelper;

/// <summary>The answer of /helper/pair.</summary>
public sealed class Pairing
{
    public string Token { get; set; } = "";
    public string? Course { get; set; }
    public string? Room { get; set; }
}

/// <summary>The answer of /helper/room-code.</summary>
public sealed class RoomCode
{
    public string Code { get; set; } = "";
    public int ChangesInMs { get; set; }
}

/// <summary>The server said no, and asking again will not help. The message is for the professor.</summary>
public sealed class RefusedException(string message) : Exception(message);

/// <summary>No answer, or not a usable one: try again. The message is for the professor.</summary>
public sealed class UnreachableException(string message, Exception? inner = null) : Exception(message, inner);

/// <summary>The two requests the helper makes (packages/backend/openapi.yaml, /api/attendance/helper).</summary>
public sealed class AttendlyServer : IDisposable
{
    private static readonly JavaScriptSerializer Json = new();
    private readonly HttpClient _http;

    /// <param name="address">e.g. https://attendly.example; http only for this computer, so nobody can read the token</param>
    /// <exception cref="RefusedException">not a usable address</exception>
    public AttendlyServer(string address)
    {
        if (!Uri.TryCreate(address.Trim(), UriKind.Absolute, out var uri)
            || !(uri.Scheme == Uri.UriSchemeHttps || (uri.Scheme == Uri.UriSchemeHttp && uri.IsLoopback)))
        {
            throw new RefusedException("Adresa duhet të fillojë me https://");
        }
        _http = new HttpClient { BaseAddress = new Uri(uri.GetLeftPart(UriPartial.Authority)), Timeout = TimeSpan.FromSeconds(8) };
    }

    public Task<Pairing> PairAsync(string code, CancellationToken cancel) =>
        SendAsync<Pairing>(
            new HttpRequestMessage(HttpMethod.Post, "/api/attendance/helper/pair")
            {
                Content = new StringContent(Json.Serialize(new { code }), Encoding.UTF8, "application/json"),
            },
            cancel);

    public Task<RoomCode> GetRoomCodeAsync(string token, CancellationToken cancel)
    {
        var request = new HttpRequestMessage(HttpMethod.Get, "/api/attendance/helper/room-code");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return SendAsync<RoomCode>(request, cancel);
    }

    public void Dispose() => _http.Dispose();

    private async Task<T> SendAsync<T>(HttpRequestMessage request, CancellationToken cancel)
    {
        try
        {
            using (request)
            using (var response = await _http.SendAsync(request, cancel))
            {
                // The server is restarting or busy: worth another try.
                if (response.StatusCode >= HttpStatusCode.InternalServerError || (int)response.StatusCode == 429)
                {
                    throw new UnreachableException("Serveri nuk po përgjigjet.");
                }
                var body = await response.Content.ReadAsStringAsync();
                if (response.IsSuccessStatusCode) return Json.Deserialize<T>(body);
                var error = Json.Deserialize<Dictionary<string, object>>(body)["error"] as string;
                throw new RefusedException(error ?? "Serveri e refuzoi kërkesën.");
            }
        }
        catch (Exception e) when (e is HttpRequestException || (e is OperationCanceledException && !cancel.IsCancellationRequested))
        {
            throw new UnreachableException("Nuk ka lidhje me serverin.", e);
        }
        catch (Exception e) when (e is ArgumentException or KeyNotFoundException or InvalidOperationException or NullReferenceException)
        {
            throw new RefusedException("Kjo adresë nuk është e Attendly-t.");
        }
    }
}
